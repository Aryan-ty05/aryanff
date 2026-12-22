from datetime import datetime, timedelta, timezone
from backend.tests.test_workflow import client, login


def _login_email(c, email):
    r = c.post('/api/auth/login', json={'email': email, 'password': 'FileFlow@123'})
    assert r.status_code == 200


def test_actionable_cross_department_clearance_flow(client):
    login(client, 'clerk')  # Revenue (dept 1)
    # Cannot request clearance from own department
    bad_self = client.post('/api/files/GOV-2026-0001/clearances', json={'to_department_id': 1, 'note': 'Invalid self request'})
    assert bad_self.status_code == 422

    # Request clearance from Urban Planning (dept 4)
    created = client.post('/api/files/GOV-2026-0001/clearances', json={'to_department_id': 4, 'note': 'Need zoning NOC for Plot 42B'})
    assert created.status_code == 201
    cid = created.json()['id']

    # Duplicate pending clearance to same dept blocked
    dup = client.post('/api/files/GOV-2026-0001/clearances', json={'to_department_id': 4, 'note': 'Duplicate request note'})
    assert dup.status_code == 409

    # Finance (unrelated dept) cannot respond
    _login_email(client, 'finance.officer@fileflow.app')
    assert client.post(f'/api/clearances/{cid}/respond', json={'status': 'Cleared', 'response_note': 'Wrong dept'}).status_code == 403

    # Urban Planning sees incoming clearance, case details, and can download public attachment
    _login_email(client, 'planning.officer@fileflow.app')
    inbox = client.get('/api/clearances?box=incoming').json()
    item = next((c for c in inbox if c['id'] == cid), None)
    assert item is not None and item['status'] == 'Pending' and item['file_id'] == 'GOV-2026-0001'
    assert item['submission_description'] and len(item['documents']) >= 1
    src_doc_id = item['documents'][0]['id']
    assert client.get(f'/api/files/GOV-2026-0001/documents/{src_doc_id}/content').status_code == 200

    # Finance (unrelated dept) still blocked from downloading Revenue's attachment
    _login_email(client, 'finance.officer@fileflow.app')
    assert client.get(f'/api/files/GOV-2026-0001/documents/{src_doc_id}/content').status_code == 403

    # Urban Planning clears it with an attached clearance NOC document
    import base64
    _login_email(client, 'planning.officer@fileflow.app')
    noc_b64 = base64.b64encode(b'Urban Planning Zoning NOC Approved for Plot 42B.').decode('ascii')
    resp = client.post(
        f'/api/clearances/{cid}/respond',
        json={
            'status': 'Cleared',
            'response_note': 'Zoning NOC approved as per master plan',
            'documents': [{'filename': 'zoning_noc.txt', 'content_type': 'text/plain', 'content_base64': noc_b64}],
        },
    )
    assert resp.status_code == 200
    assert resp.json()['status'] == 'Cleared'

    # Cannot respond twice
    assert client.post(f'/api/clearances/{cid}/respond', json={'status': 'Returned', 'response_note': 'Too late'}).status_code == 409

    # Revenue sees cleared status, attached NOC document, automatic remark, and cleared blocking_department
    login(client, 'officer')
    detail = client.get('/api/files/GOV-2026-0001').json()
    assert detail['clearances'][0]['status'] == 'Cleared'
    assert any(d['filename'] == 'zoning_noc.txt' for d in detail['documents'])
    assert any('cleared clearance request' in r['text'].lower() and 'zoning_noc.txt' in r['text'].lower() for r in detail['remarks'])
    assert detail['analysis']['blocking_department'] is None


def test_duplicate_detection_flags_similar_filings(client):
    login(client, 'clerk')
    ts = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
    r1 = client.post('/api/files', json={
        'id': 'GOV-2026-9501',
        'title': 'Stormwater drain blockage near East Market school',
        'department_id': 1,
        'stage': 'Submission',
        'entered_at': ts,
        'remark': 'Drain clogged after rain',
    })
    r2 = client.post('/api/files', json={
        'id': 'GOV-2026-9502',
        'title': 'Stormwater drain blockage near East Market school',
        'department_id': 1,
        'stage': 'Submission',
        'entered_at': ts,
        'remark': 'Repeat filing by resident',
    })
    assert r1.status_code == 201 and r2.status_code == 201

    d2 = client.get('/api/files/GOV-2026-9502').json()
    assert any(m['file_id'] == 'GOV-2026-9501' and m['similarity'] >= 0.60 for m in d2['possible_duplicates'])

    rows = {f['id']: f for f in client.get('/api/files').json()}
    assert rows['GOV-2026-9502']['duplicate_match']['file_id'] == 'GOV-2026-9501'
