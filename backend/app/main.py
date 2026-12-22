import asyncio
import csv
import io
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, Depends, HTTPException, Response, Request, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select
from .db import Base, engine, Session, get_db, ensure_schema
from .models import *
from .schemas import *
from .security import current_user, roles, verify_password, hash_password, create_session, delete_session, session_user
from .services import seed, refresh, serialize_file, audit, compute_duplicate_map, find_file_duplicates, serialize_clearance
from .citizen import router as citizen_router, seed_citizen, public_submission
from .ai_assistant import ai_config, generate_brief, generate_draft_reply, answer_question, triage_queue
from .doc_parser import save_and_extract
from .gov_integrations import lookup_pincode, fetch_public_holidays, run_department_registry_check, integration_catalog

peers = set()


async def broadcast():
    for ws in list(peers):
        try:
            await ws.send_json({'type': 'refresh', 'timestamp': now()})
        except Exception:
            peers.discard(ws)


def _refresh_all_files():
    with Session() as db:
        for f in db.scalars(select(File)):
            refresh(db, f)
        db.commit()


async def timer():
    while True:
        await asyncio.sleep(30)
        try:
            await asyncio.to_thread(_refresh_all_files)
            await broadcast()
        except Exception:
            pass


@asynccontextmanager
async def lifespan(app):
    Base.metadata.create_all(engine)
    ensure_schema()
    ai_config.reset_from_env()
    with Session() as db:
        seed(db)
        seed_citizen(db)
        ai_config.load_from_db(db)
    task = asyncio.create_task(timer())
    yield
    task.cancel()


app = FastAPI(title='FileFlow API', version='1.0.0', lifespan=lifespan)
app.state.broadcast = broadcast
app.include_router(citizen_router)


def _allowed_origins():
    """Build local origin allowlist from default ports and optional PORT/FILEFLOW_PORT."""
    ports = {'5173', '8010'}
    for key in ('PORT', 'FILEFLOW_PORT'):
        val = os.environ.get(key, '').strip()
        if val.isdigit():
            ports.add(val)
    extra = {o.strip() for o in os.environ.get('ALLOWED_ORIGINS', '').split(',') if o.strip()}
    render_url = os.environ.get('RENDER_EXTERNAL_URL', '').strip().rstrip('/')
    if render_url:
        extra.add(render_url)
    return {f'http://{host}:{port}' for host in ('127.0.0.1', 'localhost') for port in ports} | extra


@app.middleware('http')
async def origin_guard(request, call_next):
    origin = request.headers.get('origin')
    if request.method in ['POST', 'PUT', 'PATCH', 'DELETE'] and origin and origin not in _allowed_origins():
        return Response('Origin not allowed', status_code=403)
    return await call_next(request)


def public_user(u):
    return {k: getattr(u, k) for k in ['id', 'name', 'email', 'role', 'department_id', 'active']}


def scope(db, user):
    if user.role == 'citizen':
        raise HTTPException(403, 'Use your citizen workspace to view your submissions')
    q = select(File)
    if user.role in ['officer', 'clerk']:
        q = q.where(File.department_id == user.department_id)
    return list(db.scalars(q))


def get_file(db, user, id):
    if user.role == 'citizen':
        raise HTTPException(403, 'Internal file records are restricted to staff')
    f = db.get(File, id)
    if not f:
        raise HTTPException(404, 'File not found')
    if user.role in ['officer', 'clerk'] and f.department_id != user.department_id:
        raise HTTPException(403, 'File belongs to another department')
    return f


@app.get('/api/health')
def health():
    return {'status': 'ok', 'mode': os.environ.get('APP_ENV', 'local')}


@app.post('/api/auth/login')
def login(data: Login, response: Response, db=Depends(get_db)):
    user = db.scalar(select(User).where(User.email == data.email.lower(), User.active == True))
    if not user or not verify_password(data.password, user.password):
        raise HTTPException(401, 'Invalid email or password')
    token = create_session(user.id, db)
    secure_cookie = os.environ.get('COOKIE_SECURE', '').lower() in {'1', 'true', 'yes'}
    response.set_cookie('session', token, httponly=True, secure=secure_cookie, samesite='strict', max_age=28800)
    return public_user(user)


@app.post('/api/auth/logout')
def logout(request: Request, response: Response, db=Depends(get_db)):
    delete_session(request.cookies.get('session'), db)
    response.delete_cookie('session')
    return {'ok': True}


@app.get('/api/auth/me')
def me(user=Depends(current_user)):
    return public_user(user)


@app.get('/api/config')
def config(user=Depends(current_user), db=Depends(get_db)):
    return {'stages': STAGES, 'departments': [{'id': d.id, 'name': d.name} for d in db.scalars(select(Department))]}


@app.get('/api/files')
def files(user=Depends(current_user), db=Depends(get_db)):
    scoped = scope(db, user)
    dup_map = compute_duplicate_map(db, scoped)
    rows = []
    for f in scoped:
        row = serialize_file(db, f)
        matches = dup_map.get(f.id) or []
        row['duplicate_match'] = matches[0] if matches else None
        rows.append(row)
    return sorted(rows, key=lambda f: f['analysis']['priority_score'], reverse=True)


def file_detail_payload(db, f):
    remark_rows = list(db.scalars(select(Remark).where(Remark.file_id == f.id).order_by(Remark.id.desc())))
    movement_rows = list(db.scalars(select(Movement).where(Movement.file_id == f.id).order_by(Movement.id.desc())))
    action_rows = list(db.scalars(select(PendingAction).where(PendingAction.file_id == f.id).order_by(PendingAction.id.desc())))

    actor_ids = {
        uid
        for uid in (
            [r.author_id for r in remark_rows]
            + [m.actor_id for m in movement_rows]
            + [a.actor_id for a in action_rows]
        )
        if uid is not None
    }
    users_by_id = (
        {u.id: u for u in db.scalars(select(User).where(User.id.in_(actor_ids)))}
        if actor_ids
        else {}
    )

    def actor_meta(uid):
        u = users_by_id.get(uid)
        return (u.name, u.role) if u else (None, None)

    remarks = []
    for r in remark_rows:
        name, role = actor_meta(r.author_id)
        remarks.append({
            'id': r.id,
            'text': r.text,
            'created_at': r.created_at,
            'author_name': name,
            'author_role': role,
        })

    movements = []
    for m in movement_rows:
        name, role = actor_meta(m.actor_id)
        movements.append({
            'from_stage': m.from_stage,
            'to_stage': m.to_stage,
            'entered_at': m.entered_at,
            'exited_at': m.exited_at,
            'note': m.note,
            'actor_name': name,
            'actor_role': role,
        })

    actions = []
    for a in action_rows:
        name, role = actor_meta(a.actor_id)
        actions.append({
            'officer_decision': a.officer_decision,
            'note': a.note,
            'created_at': a.created_at,
            'status': a.status,
            'actor_name': name,
            'actor_role': role,
        })

    handlers_seen = {}
    for m in reversed(movement_rows):
        name, role = actor_meta(m.actor_id)
        if m.actor_id and role and role != 'citizen' and m.actor_id not in handlers_seen:
            handlers_seen[m.actor_id] = {'name': name, 'role': role}
    for a in reversed(action_rows):
        name, role = actor_meta(a.actor_id)
        if a.actor_id and role and role != 'citizen' and a.actor_id not in handlers_seen:
            handlers_seen[a.actor_id] = {'name': name, 'role': role}

    stage_moves = [m for m in movement_rows if m.from_stage is not None]
    staff_stage_actors = {
        m.actor_id
        for m in stage_moves
        if m.actor_id in users_by_id and users_by_id[m.actor_id].role != 'citizen'
    }
    single_handler_completion = bool(
        f.status in ('Resolved', 'Rejected')
        and len(stage_moves) >= 2
        and len(staff_stage_actors) == 1
    )

    completed_by = None
    if f.status == 'Resolved':
        res_move = next((m for m in movement_rows if m.to_stage == 'Resolution'), None)
        if res_move:
            name, role = actor_meta(res_move.actor_id)
            if name:
                completed_by = {'name': name, 'role': role, 'at': res_move.entered_at}
    elif f.status == 'Rejected':
        rej_act = next((a for a in action_rows if a.officer_decision == 'Reject'), None)
        if rej_act:
            name, role = actor_meta(rej_act.actor_id)
            if name:
                completed_by = {'name': name, 'role': role, 'at': rej_act.created_at}

    submission = db.scalar(select(Submission).where(Submission.file_id == f.id))
    docs = [
        {
            'id': d.id,
            'filename': d.filename,
            'content_type': d.content_type,
            'size_bytes': d.size_bytes,
            'extracted_text': d.extracted_text,
            'extraction_method': d.extraction_method,
            'uploader_role': d.uploader_role,
            'is_public': d.is_public,
            'created_at': d.created_at,
        }
        for d in db.scalars(select(FileDocument).where(FileDocument.file_id == f.id).order_by(FileDocument.id.desc()))
    ]
    clearances = [
        serialize_clearance(db, c)
        for c in db.scalars(
            select(ClearanceRequest)
            .where(ClearanceRequest.file_id == f.id)
            .order_by(ClearanceRequest.id.desc())
        )
    ]
    possible_duplicates = find_file_duplicates(db, f)
    return {
        **serialize_file(db, f),
        'remarks': remarks,
        'movements': movements,
        'actions': actions,
        'handlers': list(handlers_seen.values()),
        'single_handler_completion': single_handler_completion,
        'completed_by': completed_by,
        'documents': docs,
        'submission': public_submission(db, submission) if submission else None,
        'clearances': clearances,
        'possible_duplicates': possible_duplicates,
        'duplicate_match': possible_duplicates[0] if possible_duplicates else None,
    }


@app.get('/api/clearances')
def list_clearances(box: str = 'incoming', user=Depends(roles('clerk', 'officer', 'monitor', 'admin')), db=Depends(get_db)):
    q = select(ClearanceRequest).order_by(ClearanceRequest.id.desc())
    if user.role in ('clerk', 'officer'):
        if box == 'outgoing':
            q = q.where(ClearanceRequest.from_department_id == user.department_id)
        elif box == 'all':
            q = q.where(
                (ClearanceRequest.to_department_id == user.department_id)
                | (ClearanceRequest.from_department_id == user.department_id)
            )
        else:
            q = q.where(ClearanceRequest.to_department_id == user.department_id)
    rows = list(db.scalars(q))
    users_by_id = {u.id: u for u in db.scalars(select(User))}
    depts_by_id = {d.id: d for d in db.scalars(select(Department))}
    file_ids = {r.file_id for r in rows}
    files_by_id = (
        {f.id: f for f in db.scalars(select(File).where(File.id.in_(file_ids)))}
        if file_ids
        else {}
    )
    return [serialize_clearance(db, r, users_by_id, depts_by_id, files_by_id) for r in rows]


@app.post('/api/files/{id}/clearances', status_code=201)
async def request_clearance(
    id: str,
    data: ClearanceRequestInput,
    user=Depends(roles('clerk', 'officer')),
    db=Depends(get_db),
):
    f = get_file(db, user, id)
    if f.status in ('Resolved', 'Rejected'):
        raise HTTPException(409, f'{f.status} files cannot request clearances')
    target_dept = db.get(Department, data.to_department_id)
    if not target_dept:
        raise HTTPException(422, 'Target department not found')
    if target_dept.id == f.department_id:
        raise HTTPException(422, 'Choose a different department for cross-department clearance')
    existing_pending = db.scalar(
        select(ClearanceRequest).where(
            ClearanceRequest.file_id == f.id,
            ClearanceRequest.to_department_id == target_dept.id,
            ClearanceRequest.status == 'Pending',
        )
    )
    if existing_pending:
        raise HTTPException(409, f'A clearance request to {target_dept.name} is already pending')
    req = ClearanceRequest(
        file_id=f.id,
        from_department_id=f.department_id,
        to_department_id=target_dept.id,
        requested_by=user.id,
        request_note=data.note.strip(),
        status='Pending',
    )
    db.add(req)
    db.add(Remark(
        file_id=f.id,
        author_id=user.id,
        text=f'Awaiting clearance from {target_dept.name} department: {data.note.strip()}',
    ))
    db.flush()
    refresh(db, f)
    audit(db, user, 'CLEARANCE_REQUESTED', f.id, f'Requested from {target_dept.name}: {data.note.strip()}')
    db.commit()
    await broadcast()
    return serialize_clearance(db, req)


@app.post('/api/clearances/{clearance_id}/respond')
async def respond_clearance(
    clearance_id: int,
    data: ClearanceResponseInput,
    user=Depends(roles('clerk', 'officer')),
    db=Depends(get_db),
):
    req = db.get(ClearanceRequest, clearance_id)
    if not req:
        raise HTTPException(404, 'Clearance request not found')
    if req.to_department_id != user.department_id:
        raise HTTPException(403, 'Only the requested department can respond to this clearance')
    if req.status != 'Pending':
        raise HTTPException(409, f'Clearance request is already {req.status.lower()}')
    target_dept = db.get(Department, req.to_department_id)
    f = db.get(File, req.file_id)
    uploaded_names = []
    if data.documents:
        for item in data.documents:
            try:
                info = save_and_extract(req.file_id, item.filename, item.content_base64, item.content_type)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
            doc = FileDocument(
                file_id=req.file_id,
                filename=info['filename'],
                content_type=info['content_type'],
                size_bytes=info['size_bytes'],
                storage_path=info['storage_path'],
                extracted_text=info['extracted_text'],
                extraction_method=info['extraction_method'],
                uploaded_by=user.id,
                uploader_role=f'{target_dept.name} {user.role}',
                is_public=True,
            )
            db.add(doc)
            uploaded_names.append(doc.filename)
    req.status = data.status
    req.response_note = data.response_note.strip()
    req.responded_by = user.id
    req.responded_at = now()
    if f and f.status == 'Active':
        verb = 'cleared' if data.status == 'Cleared' else 'returned'
        doc_suffix = f' (attached: {", ".join(uploaded_names)})' if uploaded_names else ''
        db.add(Remark(
            file_id=f.id,
            author_id=user.id,
            text=f'{target_dept.name} {verb} clearance request ({user.name} · {user.role}): {req.response_note}{doc_suffix}',
        ))
        db.flush()
        refresh(db, f)
    audit_detail = f'{target_dept.name}: {req.response_note}'
    if uploaded_names:
        audit_detail += f' [docs: {", ".join(uploaded_names)}]'
    audit(db, user, f'CLEARANCE_{data.status.upper()}', req.file_id, audit_detail)
    db.commit()
    await broadcast()
    return serialize_clearance(db, req)


@app.get('/api/files/{id}')
def detail(id: str, user=Depends(current_user), db=Depends(get_db)):
    return file_detail_payload(db, get_file(db, user, id))


@app.post('/api/files/{id}/documents', status_code=201)
async def upload_document(
    id: str,
    data: DocumentUploadInput,
    user=Depends(roles('clerk', 'officer')),
    db=Depends(get_db),
):
    f = get_file(db, user, id)
    if f.status in ('Resolved', 'Rejected'):
        raise HTTPException(409, f'{f.status} files are read only')
    try:
        info = save_and_extract(id, data.filename, data.content_base64, data.content_type)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    doc = FileDocument(
        file_id=id,
        filename=info['filename'],
        content_type=info['content_type'],
        size_bytes=info['size_bytes'],
        storage_path=info['storage_path'],
        extracted_text=info['extracted_text'],
        extraction_method=info['extraction_method'],
        uploaded_by=user.id,
        uploader_role=user.role,
        is_public=data.is_public,
    )
    db.add(doc)
    db.flush()
    refresh(db, f)
    audit(db, user, 'DOCUMENT_UPLOADED', id, doc.filename)
    db.commit()
    await broadcast()
    return {
        'id': doc.id,
        'filename': doc.filename,
        'size_bytes': doc.size_bytes,
        'extraction_method': doc.extraction_method,
        'extracted_text': doc.extracted_text,
        'created_at': doc.created_at,
    }


@app.get('/api/files/{id}/documents/{doc_id}/content')
def download_document(id: str, doc_id: int, user=Depends(current_user), db=Depends(get_db)):
    via_clearance = False
    if user.role == 'citizen':
        s = db.scalar(select(Submission).where(Submission.file_id == id, Submission.citizen_id == user.id))
        if not s:
            raise HTTPException(403, 'Access denied')
    else:
        f = db.get(File, id)
        if not f:
            raise HTTPException(404, 'File not found')
        if user.role in ('officer', 'clerk') and f.department_id != user.department_id:
            shared = db.scalar(
                select(ClearanceRequest.id).where(
                    ClearanceRequest.file_id == id,
                    ClearanceRequest.to_department_id == user.department_id,
                ).limit(1)
            )
            if not shared:
                raise HTTPException(403, 'File belongs to another department')
            via_clearance = True
    doc = db.get(FileDocument, doc_id)
    if not doc or doc.file_id != id:
        raise HTTPException(404, 'Document not found')
    if (user.role == 'citizen' or via_clearance) and not doc.is_public:
        raise HTTPException(403, 'Document is internal only')
    path = Path(doc.storage_path)
    if not path.exists():
        raise HTTPException(410, 'Stored document is no longer available; free hosting may clear uploaded files after a restart')
    return Response(
        path.read_bytes(),
        media_type=doc.content_type or 'application/octet-stream',
        headers={'Content-Disposition': f'attachment; filename="{doc.filename}"'},
    )


@app.get('/api/ai/status')
def ai_status(user=Depends(roles('officer', 'clerk', 'monitor', 'admin'))):
    return ai_config.public_status()


@app.post('/api/ai/triage')
async def ai_triage(user=Depends(roles('officer', 'clerk', 'monitor', 'admin')), db=Depends(get_db)):
    return await triage_queue([serialize_file(db, f) for f in scope(db, user)])


@app.post('/api/files/{id}/ai-brief')
async def ai_brief(id: str, user=Depends(roles('officer', 'clerk', 'monitor', 'admin')), db=Depends(get_db)):
    return await generate_brief(file_detail_payload(db, get_file(db, user, id)))


@app.post('/api/files/{id}/ai-draft-reply')
async def ai_draft_reply(id: str, user=Depends(roles('officer', 'clerk')), db=Depends(get_db)):
    return await generate_draft_reply(file_detail_payload(db, get_file(db, user, id)))


@app.post('/api/files/{id}/ai-ask')
async def ai_ask(id: str, data: AIQuestionInput, user=Depends(roles('officer', 'clerk', 'monitor', 'admin')), db=Depends(get_db)):
    return await answer_question(file_detail_payload(db, get_file(db, user, id)), data.question)


@app.get('/api/integrations/status')
def integrations_status(user=Depends(roles('officer', 'clerk', 'monitor', 'admin'))):
    return integration_catalog()


@app.get('/api/integrations/pincode/{pin}')
async def integrations_pincode(pin: str):
    try:
        return await lookup_pincode(pin)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.get('/api/integrations/holidays')
async def integrations_holidays(year: int = 2026, country: str = 'IN', user=Depends(current_user)):
    try:
        return await fetch_public_holidays(year=year, country=country)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@app.post('/api/files/{id}/registry-check')
def file_registry_check(id: str, user=Depends(roles('officer', 'clerk', 'monitor', 'admin')), db=Depends(get_db)):
    payload = file_detail_payload(db, get_file(db, user, id))
    return run_department_registry_check(payload)


@app.get('/api/admin/ai-config')
def get_ai_config(user=Depends(roles('admin'))):
    return ai_config.public_status()


@app.put('/api/admin/ai-config')
async def update_ai_config(data: AIConfigInput, user=Depends(roles('admin')), db=Depends(get_db)):
    ai_config.provider = data.provider
    if data.clear_gemini_api_key:
        ai_config.gemini_api_key = ''
    elif data.gemini_api_key is not None and data.gemini_api_key.strip():
        ai_config.gemini_api_key = data.gemini_api_key.strip()
    if data.gemini_model is not None and data.gemini_model.strip():
        ai_config.gemini_model = data.gemini_model.strip()

    if data.clear_openai_api_key:
        ai_config.openai_api_key = ''
    elif data.openai_api_key is not None and data.openai_api_key.strip():
        ai_config.openai_api_key = data.openai_api_key.strip()
    if data.openai_base_url is not None and data.openai_base_url.strip():
        ai_config.openai_base_url = data.openai_base_url.strip()
    if data.openai_model is not None and data.openai_model.strip():
        ai_config.openai_model = data.openai_model.strip()
    if data.ollama_base_url is not None:
        ai_config.ollama_base_url = data.ollama_base_url.strip()
    if data.ollama_model is not None and data.ollama_model.strip():
        ai_config.ollama_model = data.ollama_model.strip()

    ai_config.save_to_db(db)
    audit(db, user, 'AI_CONFIG_UPDATED', ai_config.active_backend(), json.dumps({'provider': ai_config.provider, 'active': ai_config.active_backend()}))
    db.commit()
    await broadcast()
    return ai_config.public_status()


def ingest_one(data, db, user):
    if db.get(File, data.id):
        raise HTTPException(409, f'File {data.id} already exists')
    if not db.get(Department, data.department_id):
        raise HTTPException(422, 'Unknown department')
    if user.role == 'clerk' and data.department_id != user.department_id:
        raise HTTPException(403, 'Clerks can only register files in their department')
    application = Application(citizen_ref=f'SYN-{data.id}')
    db.add(application)
    db.flush()
    f = File(
        id=data.id,
        title=data.title,
        application_id=application.id,
        department_id=data.department_id,
        stage=data.stage,
        entered_at=data.entered_at.isoformat(),
        impact=data.impact,
        status='Resolved' if data.stage == 'Resolution' else 'Active',
    )
    db.add(f)
    db.flush()
    db.add(Movement(file_id=f.id, to_stage=f.stage, entered_at=f.entered_at, actor_id=user.id, note='Initial intake'))
    if data.remark:
        db.add(Remark(file_id=f.id, text=data.remark, author_id=user.id))
    for doc in getattr(data, 'documents', []) or []:
        try:
            info = save_and_extract(f.id, doc.filename, doc.content_base64, doc.content_type)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        db.add(
            FileDocument(
                file_id=f.id,
                filename=info['filename'],
                content_type=info['content_type'],
                size_bytes=info['size_bytes'],
                storage_path=info['storage_path'],
                extracted_text=info['extracted_text'],
                extraction_method=info['extraction_method'],
                uploaded_by=user.id,
                uploader_role=user.role,
                is_public=doc.is_public,
            )
        )
    db.flush()
    refresh(db, f)
    audit(db, user, 'FILE_INGEST', f.id)
    return f


@app.post('/api/files', status_code=201)
async def create_file(data: FileInput, user=Depends(roles('clerk', 'admin')), db=Depends(get_db)):
    f = ingest_one(data, db, user)
    db.commit()
    await broadcast()
    return serialize_file(db, f)


@app.post('/api/import', status_code=201)
async def import_files(data: list[FileInput], user=Depends(roles('clerk', 'admin')), db=Depends(get_db)):
    if not 1 <= len(data) <= 500:
        raise HTTPException(422, 'Import between 1 and 500 records')
    for row in data:
        ingest_one(row, db, user)
    db.commit()
    await broadcast()
    return {'imported': len(data)}


@app.post('/api/files/{id}/remarks')
async def remark(id: str, data: RemarkInput, user=Depends(roles('clerk', 'officer')), db=Depends(get_db)):
    f = get_file(db, user, id)
    if f.status in ('Resolved', 'Rejected'):
        raise HTTPException(409, f'{f.status} files are read only')
    db.add(Remark(file_id=id, text=data.text, author_id=user.id))
    db.flush()
    refresh(db, f)
    audit(db, user, 'REMARK_ADDED', id)
    db.commit()
    await broadcast()
    return {'ok': True}


@app.post('/api/files/{id}/move')
async def move(id: str, data: MoveInput, user=Depends(roles('clerk', 'officer')), db=Depends(get_db)):
    f = get_file(db, user, id)
    if f.status in ('Resolved', 'Rejected'):
        raise HTTPException(409, f'{f.status} files cannot be moved')
    index = STAGES.index(f.stage)
    is_forward = index < 4 and data.stage == STAGES[index + 1]
    is_backward = index > 0 and data.stage == STAGES[index - 1]
    if not (is_forward or is_backward):
        raise HTTPException(422, 'Movement must be to the next or previous workflow stage')
    if (f.stage == 'Officer Approval' or data.stage == 'Officer Approval') and user.role != 'officer':
        raise HTTPException(403, 'Officer sign-off required for approval stages')
    timestamp = now()
    for m in db.scalars(select(Movement).where(Movement.file_id == id, Movement.exited_at == None)):
        m.exited_at = timestamp
    db.add(Movement(file_id=id, from_stage=f.stage, to_stage=data.stage, entered_at=timestamp, actor_id=user.id, note=data.note))
    f.stage = data.stage
    f.entered_at = timestamp
    if data.stage == 'Resolution':
        f.status = 'Resolved'
    db.flush()
    refresh(db, f)
    audit(db, user, 'FILE_SENT_BACK' if is_backward else 'FILE_MOVED', id, data.note)
    db.commit()
    await broadcast()
    return {'ok': True}


@app.post('/api/files/{id}/reject')
async def reject_file(id: str, data: RejectInput, user=Depends(roles('officer')), db=Depends(get_db)):
    f = get_file(db, user, id)
    if f.status in ('Resolved', 'Rejected'):
        raise HTTPException(409, f'{f.status} files are read only')
    result = refresh(db, f)
    f.status = 'Rejected'
    db.add(
        PendingAction(
            file_id=id,
            recommended_action=result['recommended_action'],
            officer_decision='Reject',
            note=data.note,
            status='Recorded',
            actor_id=user.id,
        )
    )
    submission = db.scalar(select(Submission).where(Submission.file_id == id))
    if submission:
        db.add(PublicUpdate(file_id=id, author_id=user.id, author_kind='System', text='Submission closed as Rejected by the reviewing officer.'))
    db.flush()
    refresh(db, f)
    audit(db, user, 'FILE_REJECTED', id, data.note)
    db.commit()
    await broadcast()
    return {'ok': True}


@app.post('/api/files/{id}/actions')
async def action(id: str, data: ActionInput, user=Depends(roles('officer')), db=Depends(get_db)):
    f = get_file(db, user, id)
    if f.status in ('Resolved', 'Rejected'):
        raise HTTPException(409, f'{f.status} files are read only')
    result = refresh(db, f)
    row = PendingAction(
        file_id=id,
        recommended_action=result['recommended_action'],
        officer_decision=data.action,
        note=data.note,
        status='Recorded',
        actor_id=user.id,
    )
    db.add(row)
    db.flush()
    if data.action == 'Escalate':
        db.add(Escalation(action_id=row.id, department_id=f.department_id))
    audit(db, user, 'OFFICER_ACTION', id, data.action + ': ' + data.note)
    db.commit()
    await broadcast()
    return {'ok': True}


@app.get('/api/alerts')
def alerts(user=Depends(current_user), db=Depends(get_db)):
    ids = [f.id for f in scope(db, user)]
    if not ids:
        return []
    return [
        {'id': a.id, 'file_id': a.file_id, 'severity': a.severity, 'created_at': a.created_at}
        for a in db.scalars(select(Alert).where(Alert.file_id.in_(ids), Alert.is_active == True).order_by(Alert.id.desc()))
    ]


@app.get('/api/escalations')
def escalations(user=Depends(roles('officer', 'monitor', 'admin')), db=Depends(get_db)):
    q = (
        select(Escalation, PendingAction, File)
        .join(PendingAction, Escalation.action_id == PendingAction.id)
        .join(File, PendingAction.file_id == File.id)
        .order_by(Escalation.id.desc())
    )
    if user.role == 'officer':
        q = q.where(File.department_id == user.department_id)
    rows = db.execute(q).all()
    return [
        {
            'id': esc.id,
            'file_id': f.id,
            'title': f.title,
            'stage': f.stage,
            'status': f.status,
            'department_id': f.department_id,
            'department': db.get(Department, f.department_id).name,
            'note': act.note,
            'created_at': esc.created_at,
        }
        for esc, act, f in rows
    ]


@app.get('/api/admin/slas')
def slas(user=Depends(roles('admin')), db=Depends(get_db)):
    return [{k: getattr(s, k) for k in ['id', 'department_id', 'stage', 'max_hours', 'warning_hours']} for s in db.scalars(select(SLA))]


@app.put('/api/admin/slas/{id}')
async def update_sla(id: int, data: SLAInput, user=Depends(roles('admin')), db=Depends(get_db)):
    s = db.get(SLA, id)
    if not s:
        raise HTTPException(404, 'Rule not found')
    s.max_hours = data.max_hours
    s.warning_hours = data.warning_hours
    db.flush()
    for f in db.scalars(select(File).where(File.department_id == s.department_id, File.stage == s.stage)):
        refresh(db, f)
    audit(db, user, 'SLA_UPDATED', id, json.dumps(data.model_dump()))
    db.commit()
    await broadcast()
    return {'ok': True}


@app.get('/api/admin/users')
def users(user=Depends(roles('admin')), db=Depends(get_db)):
    return [public_user(u) for u in db.scalars(select(User))]


@app.post('/api/admin/users', status_code=201)
async def add_user(data: UserInput, user=Depends(roles('admin')), db=Depends(get_db)):
    if db.scalar(select(User).where(User.email == data.email.lower())):
        raise HTTPException(409, 'Email already exists')
    if data.role != 'citizen' and not db.get(Department, data.department_id):
        raise HTTPException(422, 'Unknown department')
    u = User(
        **{
            **data.model_dump(),
            'department_id': None if data.role == 'citizen' else data.department_id,
            'email': data.email.lower(),
            'password': hash_password(data.password),
        }
    )
    db.add(u)
    db.flush()
    if u.role == 'citizen':
        db.add(CitizenProfile(user_id=u.id))
    audit(db, user, 'USER_CREATED', u.id, f'{u.email} ({u.role})')
    db.commit()
    await broadcast()
    return public_user(u)


@app.put('/api/admin/users/{id}')
async def update_user(id: int, data: UserUpdateInput, user=Depends(roles('admin')), db=Depends(get_db)):
    u = db.get(User, id)
    if not u:
        raise HTTPException(404, 'User not found')
    if id == user.id and data.role != 'admin':
        raise HTTPException(422, 'You cannot change your own administrator role')
    if data.role != 'citizen' and not db.get(Department, data.department_id):
        raise HTTPException(422, 'Unknown department')
    u.role = data.role
    u.department_id = None if data.role == 'citizen' else data.department_id
    if u.role == 'citizen' and not db.get(CitizenProfile, u.id):
        db.add(CitizenProfile(user_id=u.id))
    audit(db, user, 'USER_UPDATED', u.id, json.dumps({'role': u.role, 'department_id': u.department_id}))
    db.commit()
    await broadcast()
    return public_user(u)


@app.patch('/api/admin/users/{id}')
async def toggle_user(id: int, user=Depends(roles('admin')), db=Depends(get_db)):
    if id == user.id:
        raise HTTPException(422, 'You cannot deactivate your own account')
    u = db.get(User, id)
    if not u:
        raise HTTPException(404, 'User not found')
    u.active = not u.active
    audit(db, user, 'USER_STATUS', id, 'Active' if u.active else 'Disabled')
    db.commit()
    await broadcast()
    return public_user(u)


@app.get('/api/audit')
def logs(user=Depends(roles('admin', 'monitor')), db=Depends(get_db)):
    user_map = {u.id: u for u in db.scalars(select(User))}
    entries = list(db.scalars(select(Audit).order_by(Audit.id.desc()).limit(200)))
    result = []
    for a in entries:
        actor = user_map.get(a.user_id)
        result.append({
            'id': a.id,
            'user_id': a.user_id,
            'actor_name': actor.name if actor else f'User #{a.user_id}',
            'actor_email': actor.email if actor else '',
            'actor_role': actor.role if actor else '',
            'action_type': a.action_type,
            'entity_ref': a.entity_ref,
            'detail': a.detail,
            'timestamp': a.timestamp,
        })
    return result


@app.get('/api/reports.csv')
def report(user=Depends(roles('monitor', 'officer')), db=Depends(get_db)):
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(['File ID', 'Title', 'Department', 'Stage', 'Status', 'Impact', 'Dwell hours', 'Priority', 'Probable cause', 'Recommended action', 'Escalated'])
    for f in scope(db, user):
        row = serialize_file(db, f)
        a = row['analysis']
        writer.writerow([
            f.id,
            f.title,
            row['department'],
            f.stage,
            a['status'],
            f.impact,
            a['dwell_hours'],
            a['priority_score'],
            a['delay_reason'],
            a['recommended_action'],
            'Yes' if row['escalated'] else 'No',
        ])
    return Response(out.getvalue(), media_type='text/csv', headers={'Content-Disposition': 'attachment; filename=fileflow-report.csv'})


@app.websocket('/ws/alerts')
async def websocket(ws: WebSocket):
    origin = ws.headers.get('origin')
    if origin and origin not in _allowed_origins():
        await ws.close(code=1008)
        return
    with Session() as db:
        user = session_user(ws.cookies.get('session'), db)
    if not user:
        await ws.close(code=1008)
        return
    await ws.accept()
    peers.add(ws)
    try:
        await ws.send_json({'type': 'connected'})
        while True:
            await ws.receive_text()
            with Session() as db:
                if not session_user(ws.cookies.get('session'), db):
                    await ws.close(code=1008)
                    break
    except WebSocketDisconnect:
        pass
    finally:
        peers.discard(ws)


dist = Path(__file__).resolve().parents[2] / 'frontend' / 'dist'
if dist.exists():
    app.mount('/', StaticFiles(directory=dist, html=True), name='frontend')
