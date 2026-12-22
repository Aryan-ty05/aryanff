import base64
import hashlib
import json
import os
import secrets
from datetime import datetime, timedelta, timezone
from sqlalchemy import select, text
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity
from .models import *
from .intelligence import analyze
from .security import hash_password
from .schemas import STAGES
from .doc_parser import save_and_extract


def audit(db, user, action, entity, detail=''):
    db.add(Audit(user_id=user.id, action_type=action, entity_ref=str(entity), detail=detail))


def refresh(db, file):
    remarks = list(db.scalars(select(Remark).where(Remark.file_id == file.id).order_by(Remark.id.desc())))
    submission = db.scalar(select(Submission).where(Submission.file_id == file.id))
    citizen_msgs = list(
        db.scalars(
            select(PublicUpdate)
            .where(PublicUpdate.file_id == file.id, PublicUpdate.author_kind == 'Citizen')
            .order_by(PublicUpdate.id.desc())
        )
    )
    docs = list(db.scalars(select(FileDocument).where(FileDocument.file_id == file.id).order_by(FileDocument.id.desc())))
    sla = db.scalar(select(SLA).where(SLA.department_id == file.department_id, SLA.stage == file.stage))

    remark_text = ' '.join(r.text for r in remarks[:3]) if remarks else ''
    sub_parts = []
    if submission and submission.description:
        sub_parts.append(submission.description)
    for m in citizen_msgs[:3]:
        sub_parts.append(m.text)
    submission_text = ' '.join(sub_parts)
    doc_text = ' '.join(
        d.extracted_text for d in docs[:4]
        if d.extracted_text and d.extraction_method not in ('image-metadata', 'pdf-no-text-layer')
    )

    evidence_sources = []
    if remarks:
        evidence_sources.append(f'Staff remarks ({len(remarks)})')
    if submission:
        evidence_sources.append('Citizen submission')
    if docs:
        evidence_sources.append(f'Uploaded documents ({len(docs)})')
    if not evidence_sources:
        evidence_sources.append('Stage SLA baseline')

    result = analyze(
        file,
        remark_text,
        sla,
        title=file.title,
        submission_text=submission_text,
        document_text=doc_text,
        evidence_sources=evidence_sources,
    )
    pending_reqs = list(db.scalars(
        select(ClearanceRequest).where(ClearanceRequest.file_id == file.id, ClearanceRequest.status == 'Pending')
    ))
    if pending_reqs:
        target_name = db.get(Department, pending_reqs[0].to_department_id).name
        if not result.get('blocking_department'):
            result['blocking_department'] = target_name
        if result.get('delay_reason') == 'unclassified':
            result['delay_reason'] = 'cross_dept_dependency'
            result['confidence'] = 0.9
    elif remarks and 'cleared clearance request' in remarks[0].text.lower():
        result['blocking_department'] = None
        if result.get('delay_reason') == 'cross_dept_dependency':
            result['delay_reason'] = 'unclassified'
            result['confidence'] = 0
    row = db.scalar(select(Analysis).where(Analysis.file_id == file.id))
    if not row:
        row = Analysis(file_id=file.id)
        db.add(row)
    row.result = json.dumps(result)
    row.created_at = now()

    active = list(db.scalars(select(Alert).where(Alert.file_id == file.id, Alert.is_active == True)))
    if file.status not in ('Resolved', 'Rejected') and result['status'] in ['Breached', 'At risk']:
        if not active:
            db.add(Alert(file_id=file.id, severity=result['status']))
        for alert in active:
            alert.severity = result['status']
    else:
        for alert in active:
            alert.is_active = False
            alert.cleared_at = now()
    db.flush()
    return result


def serialize_file(db, file):
    analysis_row = db.scalar(select(Analysis).where(Analysis.file_id == file.id))
    analysis = json.loads(analysis_row.result)
    submission = db.scalar(select(Submission).where(Submission.file_id == file.id))
    latest_action = db.scalar(select(PendingAction).where(PendingAction.file_id == file.id).order_by(PendingAction.id.desc()))
    has_escalation = bool(
        db.scalar(
            select(Escalation.id)
            .join(PendingAction, Escalation.action_id == PendingAction.id)
            .where(PendingAction.file_id == file.id)
            .limit(1)
        )
    )
    doc_count = len(list(db.scalars(select(FileDocument.id).where(FileDocument.file_id == file.id))))
    dismissed = bool(
        latest_action
        and latest_action.officer_decision == 'Dismiss recommendation'
    )
    clerk_verified = False
    if file.stage != 'Submission':
        clerk_moved = db.scalar(
            select(Movement.id)
            .join(User, Movement.actor_id == User.id)
            .where(Movement.file_id == file.id, User.role == 'clerk', Movement.to_stage != 'Submission')
            .limit(1)
        )
        clerk_remarked = (
            db.scalar(
                select(Remark.id)
                .join(User, Remark.author_id == User.id)
                .where(Remark.file_id == file.id, User.role == 'clerk')
                .limit(1)
            )
            if not clerk_moved
            else None
        )
        clerk_verified = bool(clerk_moved or clerk_remarked)
    pending_clearances = len(list(db.scalars(
        select(ClearanceRequest.id).where(ClearanceRequest.file_id == file.id, ClearanceRequest.status == 'Pending')
    )))
    return {
        **{key: getattr(file, key) for key in ['id', 'title', 'department_id', 'stage', 'entered_at', 'impact', 'status']},
        'department': db.get(Department, file.department_id).name,
        'analysis': analysis,
        'submission_kind': submission.kind if submission else None,
        'submission_channel': submission.channel if submission else None,
        'last_decision': latest_action.officer_decision if latest_action else None,
        'escalated': has_escalation,
        'document_count': doc_count,
        'recommendation_dismissed': dismissed,
        'clerk_verified': clerk_verified,
        'pending_clearances': pending_clearances,
    }


def compute_duplicate_map(db, files, threshold=0.60, limit=3):
    """Compute possible duplicate matches per file within each department using TF-IDF cosine similarity."""
    if not files:
        return {}
    file_ids = [f.id for f in files]
    subs = {
        s.file_id: s.description or ''
        for s in db.scalars(select(Submission).where(Submission.file_id.in_(file_ids)))
    }
    by_dept = {}
    for f in files:
        by_dept.setdefault(f.department_id, []).append(f)

    result = {f.id: [] for f in files}
    for dept_files in by_dept.values():
        if len(dept_files) < 2:
            continue
        texts = [f"{f.title} {subs.get(f.id, '')}".strip() for f in dept_files]
        try:
            vec = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, stop_words='english')
            matrix = vec.fit_transform(texts)
            if matrix.shape[1] == 0:
                continue
            sims = cosine_similarity(matrix)
        except ValueError:
            continue
        for i, src in enumerate(dept_files):
            matches = []
            for j, other in enumerate(dept_files):
                if i == j or other.status == 'Rejected':
                    continue
                score = float(sims[i, j])
                if score >= threshold:
                    matches.append({
                        'file_id': other.id,
                        'title': other.title,
                        'stage': other.stage,
                        'status': other.status,
                        'similarity': round(score, 2),
                    })
            matches.sort(key=lambda m: m['similarity'], reverse=True)
            result[src.id] = matches[:limit]
    return result


def find_file_duplicates(db, target_file, threshold=0.60, limit=3):
    """Find possible duplicate matches for a single file within its owning department."""
    dept_files = list(db.scalars(select(File).where(File.department_id == target_file.department_id)))
    return compute_duplicate_map(db, dept_files, threshold=threshold, limit=limit).get(target_file.id, [])


def serialize_clearance(db, req, users_by_id=None, depts_by_id=None, files_by_id=None):
    f = files_by_id.get(req.file_id) if files_by_id else db.get(File, req.file_id)
    from_d = depts_by_id.get(req.from_department_id) if depts_by_id else db.get(Department, req.from_department_id)
    to_d = depts_by_id.get(req.to_department_id) if depts_by_id else db.get(Department, req.to_department_id)
    req_u = users_by_id.get(req.requested_by) if users_by_id else db.get(User, req.requested_by)
    res_u = (users_by_id.get(req.responded_by) if users_by_id else db.get(User, req.responded_by)) if req.responded_by else None
    sub = db.scalar(select(Submission).where(Submission.file_id == req.file_id))
    docs = [
        {
            'id': d.id,
            'filename': d.filename,
            'size_bytes': d.size_bytes,
            'extraction_method': d.extraction_method,
            'uploader_role': d.uploader_role,
            'created_at': d.created_at,
        }
        for d in db.scalars(
            select(FileDocument)
            .where(FileDocument.file_id == req.file_id, FileDocument.is_public == True)
            .order_by(FileDocument.id.desc())
        )
    ]
    return {
        'id': req.id,
        'file_id': req.file_id,
        'file_title': f.title if f else req.file_id,
        'file_stage': f.stage if f else None,
        'file_status': f.status if f else None,
        'file_impact': f.impact if f else None,
        'submission_kind': sub.kind if sub else None,
        'applicant_name': sub.applicant_name if sub else None,
        'submission_description': sub.description if sub else '',
        'documents': docs,
        'from_department_id': req.from_department_id,
        'from_department': from_d.name if from_d else str(req.from_department_id),
        'to_department_id': req.to_department_id,
        'to_department': to_d.name if to_d else str(req.to_department_id),
        'requested_by_name': req_u.name if req_u else None,
        'requested_by_role': req_u.role if req_u else None,
        'request_note': req.request_note,
        'status': req.status,
        'response_note': req.response_note or '',
        'responded_by_name': res_u.name if res_u else None,
        'responded_by_role': res_u.role if res_u else None,
        'created_at': req.created_at,
        'responded_at': req.responded_at,
    }


def _attach_seed_doc(db, file_id: str, filename: str, text_content: str, uploader_id: int, uploader_role: str):
    b64 = base64.b64encode(text_content.encode('utf-8')).decode('ascii')
    info = save_and_extract(file_id, filename, b64, 'text/plain')
    db.add(
        FileDocument(
            file_id=file_id,
            filename=info['filename'],
            content_type=info['content_type'],
            size_bytes=info['size_bytes'],
            storage_path=info['storage_path'],
            extracted_text=info['extracted_text'],
            extraction_method=info['extraction_method'],
            uploaded_by=uploader_id,
            uploader_role=uploader_role,
            is_public=True,
        )
    )


DEPARTMENTS = ['Revenue', 'Finance', 'Public Works', 'Urban Planning', 'Legal & Compliance']
DEFAULT_SLA_LIMITS = [24, 72, 120, 48, 24]
DEMO_STAFF_SPECS = [
    (1, 'Ananya Sharma', 'officer@fileflow.app', 'officer', 'Revenue'),
    (2, 'Rahul Verma', 'clerk@fileflow.app', 'clerk', 'Revenue'),
    (3, 'Meera Rao', 'monitor@fileflow.app', 'monitor', 'Revenue'),
    (4, 'System Administrator', 'admin@fileflow.app', 'admin', 'Revenue'),
    (5, 'Vikram Nair', 'finance.officer@fileflow.app', 'officer', 'Finance'),
    (6, 'Priya Menon', 'finance.clerk@fileflow.app', 'clerk', 'Finance'),
    (7, 'Arjun Deshmukh', 'pw.officer@fileflow.app', 'officer', 'Public Works'),
    (8, 'Kavita Joshi', 'pw.clerk@fileflow.app', 'clerk', 'Public Works'),
    (10, 'Rohan Kulkarni', 'planning.officer@fileflow.app', 'officer', 'Urban Planning'),
    (11, 'Sneha Iyer', 'planning.clerk@fileflow.app', 'clerk', 'Urban Planning'),
    (12, 'Nikhil Bansal', 'legal.officer@fileflow.app', 'officer', 'Legal & Compliance'),
    (13, 'Pooja Nair', 'legal.clerk@fileflow.app', 'clerk', 'Legal & Compliance'),
]


def _sync_pg_sequences(db, tables=('departments', 'users', 'sla_rules')):
    if db.bind and db.bind.dialect.name == 'postgresql':
        for tbl in tables:
            db.execute(
                text(f"SELECT setval(pg_get_serial_sequence('{tbl}', 'id'), COALESCE((SELECT MAX(id) FROM {tbl}), 1), true)")
            )


def ensure_extended_departments(db, seed_demo_users=True):
    """Idempotently add any missing default departments, SLA rules, and optional demo staff accounts."""
    dept_by_name = {d.name: d for d in db.scalars(select(Department))}
    changed = False
    for idx, name in enumerate(DEPARTMENTS, 1):
        if name not in dept_by_name:
            # Prefer canonical ID if unoccupied so seeded references remain predictable
            kwargs = {'name': name}
            if db.get(Department, idx) is None:
                kwargs['id'] = idx
            d = Department(**kwargs)
            db.add(d)
            db.flush()
            dept_by_name[name] = d
            changed = True

    existing_slas = {(s.department_id, s.stage) for s in db.scalars(select(SLA))}
    for d in dept_by_name.values():
        for stage, limit in zip(STAGES, DEFAULT_SLA_LIMITS):
            if (d.id, stage) not in existing_slas:
                db.add(SLA(department_id=d.id, stage=stage, max_hours=limit, warning_hours=limit * 0.8))
                changed = True

    if seed_demo_users:
        existing_emails = {u.email for u in db.scalars(select(User))}
        pw = hash_password('FileFlow@123')
        for _, name, email, role, dept_name in DEMO_STAFF_SPECS:
            if email not in existing_emails:
                db.add(User(
                    name=name,
                    email=email,
                    password=pw,
                    role=role,
                    department_id=dept_by_name[dept_name].id,
                    active=True,
                ))
                changed = True

    if changed:
        db.flush()
        _sync_pg_sequences(db)
        db.commit()


def seed(db):
    seed_demo_users = os.environ.get('SEED_DEMO_USERS', 'true').lower() in {'1', 'true', 'yes'}
    admin_email = os.environ.get('ADMIN_EMAIL', '').strip().lower()
    admin_password = os.environ.get('ADMIN_PASSWORD', '')
    if not seed_demo_users and (not admin_email or len(admin_password) < 12):
        raise RuntimeError('Set ADMIN_EMAIL and an ADMIN_PASSWORD of at least 12 characters when SEED_DEMO_USERS is disabled')

    existing_users = list(db.scalars(select(User)))
    if existing_users:
        ensure_extended_departments(db, seed_demo_users=seed_demo_users)
        if not seed_demo_users:
            demo_emails = {
                'officer@fileflow.app', 'clerk@fileflow.app', 'monitor@fileflow.app',
                'admin@fileflow.app', 'finance.officer@fileflow.app', 'finance.clerk@fileflow.app',
                'pw.officer@fileflow.app', 'pw.clerk@fileflow.app',
                'planning.officer@fileflow.app', 'planning.clerk@fileflow.app',
                'legal.officer@fileflow.app', 'legal.clerk@fileflow.app',
                'citizen@fileflow.app',
            }
            for user in existing_users:
                if user.email in demo_emails and user.email != admin_email:
                    user.active = False
            admin = db.scalar(select(User).where(User.email == admin_email))
            if admin is None:
                admin = User(
                    name='FileFlow Administrator',
                    email=admin_email,
                    password=hash_password(admin_password),
                    role='admin',
                    department_id=None,
                )
                db.add(admin)
            elif admin.role != 'admin':
                raise RuntimeError('ADMIN_EMAIL is already assigned to a non-administrator account')
            elif admin.email == 'admin@fileflow.app':
                admin.password = hash_password(admin_password)
            admin.active = True
            db.commit()
        return
    for i, name in enumerate(DEPARTMENTS, 1):
        db.add(Department(id=i, name=name))
    db.flush()

    pw = hash_password('FileFlow@123') if seed_demo_users else hash_password(secrets.token_urlsafe(32))
    staff_users = [
        (1, 'Ananya Sharma', 'officer@fileflow.app', 'officer', 1),
        (2, 'Rahul Verma', 'clerk@fileflow.app', 'clerk', 1),
        (3, 'Meera Rao', 'monitor@fileflow.app', 'monitor', 1),
        (4, 'System Administrator', 'admin@fileflow.app', 'admin', 1),
        (5, 'Vikram Nair', 'finance.officer@fileflow.app', 'officer', 2),
        (6, 'Priya Menon', 'finance.clerk@fileflow.app', 'clerk', 2),
        (7, 'Arjun Deshmukh', 'pw.officer@fileflow.app', 'officer', 3),
        (8, 'Kavita Joshi', 'pw.clerk@fileflow.app', 'clerk', 3),
        (10, 'Rohan Kulkarni', 'planning.officer@fileflow.app', 'officer', 4),
        (11, 'Sneha Iyer', 'planning.clerk@fileflow.app', 'clerk', 4),
        (12, 'Nikhil Bansal', 'legal.officer@fileflow.app', 'officer', 5),
        (13, 'Pooja Nair', 'legal.clerk@fileflow.app', 'clerk', 5),
    ]
    for uid, name, email, role, dept in staff_users:
        if uid == 4 and not seed_demo_users:
            name, email, pw = 'FileFlow Administrator', admin_email, hash_password(admin_password)
        db.add(User(
            id=uid,
            name=name,
            email=email,
            password=pw if seed_demo_users or uid == 4 else hash_password(secrets.token_urlsafe(32)),
            role=role,
            department_id=dept,
            active=seed_demo_users or uid == 4,
        ))

    citizen_user = User(
        id=9,
        name='Asha Patel',
        email='citizen@fileflow.app',
        password=pw if seed_demo_users else hash_password(secrets.token_urlsafe(32)),
        role='citizen',
        department_id=None,
        active=seed_demo_users,
    )
    db.add(citizen_user)
    db.flush()
    db.add(CitizenProfile(user_id=citizen_user.id, phone='+91 98100 44210', locality='Central Ward'))

    for department in range(1, len(DEPARTMENTS) + 1):
        for stage, limit in zip(STAGES, DEFAULT_SLA_LIMITS):
            db.add(SLA(department_id=department, stage=stage, max_hours=limit, warning_hours=limit * 0.8))
    db.flush()

    titles = [
        'Land mutation request',
        'Infrastructure grant release',
        'Residence certificate',
        'Road maintenance clearance',
        'Pension verification',
        'Building plan zoning NOC',
        'Property tax correction',
        'Title dispute legal vetting',
        'Water connection approval',
        'Community centre proposal',
        'Layout conversion approval',
        'Compliance clearance review',
    ]
    remarks = [
        'Awaiting clearance from Finance department',
        'Missing documents: applicant address proof required',
        'Verification pending field inspection',
        'Officer approval signature pending',
        'Documents received and processing normally',
        'Awaiting response from Public Works department',
        'Zoning NOC awaited from Urban Planning department',
        'Title vetting pending with Legal & Compliance department',
        'Tax record confirmation awaited from Revenue department',
    ]

    # Balanced 6 files per department (30 total), preserving existing test file IDs in depts 1/2/3
    dept_cycle = [
        1, 2, 3, 1, 2, 4, 1, 5, 3, 1,
        4, 5, 1, 2, 3, 4, 5, 2, 3, 4,
        5, 2, 3, 4, 5, 2, 3, 4, 5, 1,
    ]
    seeded_files = []
    for i in range(30):
        stage = STAGES[i % 5]
        dept = dept_cycle[i]
        hours = [168, 96, 144, 74, 8, 12, 32, 110, 4, 18][i % 10]
        entered = (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()
        app = Application(citizen_ref=f'SYN-{i + 1:04}')
        db.add(app)
        db.flush()
        file = File(
            id=f'GOV-2026-{i + 1:04}',
            title=titles[i % len(titles)],
            application_id=app.id,
            department_id=dept,
            stage=stage,
            entered_at=entered,
            impact=['High', 'Normal', 'Critical'][i % 3],
            status='Resolved' if stage == 'Resolution' else 'Active',
        )
        db.add(file)
        db.flush()
        db.add(Movement(file_id=file.id, from_stage=None, to_stage=stage, entered_at=entered, actor_id=2, note='Initial workflow intake'))
        # Pick remark that creates rich cross-department interactions without self-blocking
        remark_text = remarks[i % len(remarks)]
        if i == 0:
            remark_text = 'Awaiting clearance from Finance department'
        db.add(Remark(file_id=file.id, author_id=2, text=remark_text))
        seeded_files.append(file)

    # Link realistic citizen portal & clerk-assisted submissions across 6 of the 30 files
    citizen_cases = [
        (
            'GOV-2026-0001',
            citizen_user.id,
            citizen_user.id,
            'Application',
            'Citizen portal',
            'Asha Patel',
            '+91 98100 44210',
            'Requesting land mutation update for Plot 42B, Central Ward following registered sale deed execution. Inter-department tax clearance from Finance was requested.',
            None,
            [
                ('System', citizen_user.id, 'Application received and registered for Revenue departmental review.'),
                ('Department', 2, 'Initial scrutiny completed; referred to Finance wing for tax clearance confirmation.'),
            ],
        ),
        (
            'GOV-2026-0004',
            citizen_user.id,
            citizen_user.id,
            'Complaint',
            'Citizen portal',
            'Asha Patel',
            '+91 98100 44210',
            'Stormwater drain along Market Lane has remained blocked for two weeks causing waterlogging near the primary school gate.',
            None,
            [
                ('System', citizen_user.id, 'Complaint registered for Revenue / ward verification.'),
                ('Department', 1, 'Field inspection requested; escalation logged due to priority public safety impact.'),
            ],
        ),
        (
            'GOV-2026-0007',
            citizen_user.id,
            citizen_user.id,
            'Application',
            'Citizen portal',
            'Asha Patel',
            '+91 98100 44210',
            'Residence certificate application for ward scholarship verification. Utility bill and signed declaration enclosed.',
            None,
            [
                ('System', citizen_user.id, 'Application received and assigned to Revenue verification desk.'),
                ('Department', 2, 'Please confirm current house number on utility bill matches ward roll.'),
                ('Citizen', citizen_user.id, 'Confirmed: House 14-A, Central Ward matches electricity meter #E-8821.'),
            ],
        ),
        (
            'GOV-2026-0005',
            citizen_user.id,
            citizen_user.id,
            'Application',
            'Citizen portal',
            'Asha Patel',
            '+91 98100 44210',
            'Senior citizen pension verification renewal for financial year 2026-27 with updated bank passbook details.',
            None,
            [
                ('System', citizen_user.id, 'Application registered in Finance department.'),
            ],
        ),
        (
            'GOV-2026-0010',
            citizen_user.id,
            citizen_user.id,
            'Application',
            'Citizen portal',
            'Asha Patel',
            '+91 98100 44210',
            'Property tax assessment correction for residential duplex unit 9C after plinth area re-measurement.',
            None,
            [
                ('System', citizen_user.id, 'Application received in Revenue department.'),
                ('Department', 1, 'Assessment order updated and signed. Your corrected tax demand is now active.'),
            ],
        ),
        (
            'GOV-2026-0013',
            None,
            2,
            'Complaint',
            'Clerk assisted',
            'Ramesh Kulkarni',
            '+91 98220 11340',
            'Walk-in grievance regarding delayed issuance of residence certificate for ward 7 senior citizen medical scheme.',
            hashlib.sha256('ASSISTED-DEMO-0013'.encode()).hexdigest(),
            [
                ('System', 2, 'Complaint registered at service desk and receipt issued to applicant.'),
            ],
        ),
    ]

    for fid, cid, sub_by, kind, channel, app_name, phone, desc, rhash, updates in citizen_cases:
        db.add(
            Submission(
                file_id=fid,
                citizen_id=cid,
                submitted_by=sub_by,
                kind=kind,
                channel=channel,
                applicant_name=app_name,
                phone=phone,
                description=desc,
                receipt_hash=rhash,
            )
        )
        for author_kind, auth_id, txt in updates:
            db.add(PublicUpdate(file_id=fid, author_id=auth_id, author_kind=author_kind, text=txt))

    # Attach sample parsed documents so AI file reading works out of the box
    _attach_seed_doc(
        db,
        'GOV-2026-0001',
        'sale_deed_summary.txt',
        'Registered Sale Deed #SD-2026-4418\nParcel: Plot 42B, Central Ward\nBuyer: Asha Patel\nArea: 1,450 sq ft\nNote: Pending Finance property tax no-dues clearance certificate.',
        citizen_user.id,
        'citizen',
    )
    _attach_seed_doc(
        db,
        'GOV-2026-0007',
        'utility_residence_proof.txt',
        'Municipal Electricity Bill\nConsumer: Asha Patel\nAddress: House 14-A, Central Ward\nMeter ID: E-8821\nStatus: Paid through October 2026.',
        citizen_user.id,
        'citizen',
    )
    _attach_seed_doc(
        db,
        'GOV-2026-0004',
        'ward_inspection_brief.txt',
        'Ward 4 Inspection Note\nLocation: Market Lane near Primary School Gate\nObservation: Culvert blocked by silt and construction debris; requires Public Works desilting crew.',
        2,
        'clerk',
    )

    # Seed officer decisions, an escalation, and initial audit log entries
    esc_action = PendingAction(
        file_id='GOV-2026-0004',
        recommended_action='Escalate',
        officer_decision='Escalate',
        note='Urgent drainage clearance escalated due to school gate waterlogging and SLA breach.',
        status='Recorded',
        actor_id=1,
    )
    db.add(esc_action)
    db.flush()
    db.add(Escalation(action_id=esc_action.id, department_id=1))
    db.add(
        PendingAction(
            file_id='GOV-2026-0001',
            recommended_action='Follow up',
            officer_decision='Follow up',
            note='Reminder sent to Finance accounts wing for tax clearance certificate.',
            status='Recorded',
            actor_id=1,
        )
    )
    db.add(
        PendingAction(
            file_id='GOV-2026-0010',
            recommended_action='Review',
            officer_decision='Review',
            note='Re-measurement verified and corrected assessment approved.',
            status='Recorded',
            actor_id=1,
        )
    )

    db.add(Audit(user_id=4, action_type='SYSTEM_SEEDED', entity_ref='30 files', detail='Initialised departments, staff accounts, SLAs and citizen cases'))
    db.add(Audit(user_id=2, action_type='CITIZEN_SUBMISSION', entity_ref='GOV-2026-0001', detail='Land mutation request linked to citizen portal'))
    db.add(Audit(user_id=1, action_type='OFFICER_ACTION', entity_ref='GOV-2026-0004', detail='Escalate: Urgent drainage clearance escalated'))
    db.add(Audit(user_id=1, action_type='OFFICER_ACTION', entity_ref='GOV-2026-0001', detail='Follow up: Finance tax clearance reminder'))

    db.flush()
    for file in seeded_files:
        refresh(db, file)
    _sync_pg_sequences(db)
    db.commit()
