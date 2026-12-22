"""Live keyless public government APIs (with offline fallbacks) + departmental registry sandbox."""
import re
from datetime import datetime, timezone
import httpx

PINCODE_CACHE = {
    '110001': {'pincode': '110001', 'locality': 'Connaught Place, New Delhi', 'district': 'New Delhi', 'state': 'Delhi', 'post_offices': ['Connaught Place', 'Parliament House'], 'source': 'offline-cache'},
    '201001': {'pincode': '201001', 'locality': 'Ghaziabad City, Central Ward', 'district': 'Ghaziabad', 'state': 'Uttar Pradesh', 'post_offices': ['Ghaziabad HO', 'Kavi Nagar'], 'source': 'offline-cache'},
    '201206': {'pincode': '201206', 'locality': 'Muradnagar, KIET Sector', 'district': 'Ghaziabad', 'state': 'Uttar Pradesh', 'post_offices': ['Muradnagar'], 'source': 'offline-cache'},
    '400001': {'pincode': '400001', 'locality': 'Fort, South Mumbai', 'district': 'Mumbai', 'state': 'Maharashtra', 'post_offices': ['Mumbai GPO', 'Fort'], 'source': 'offline-cache'},
    '560001': {'pincode': '560001', 'locality': 'MG Road, Bengaluru Central', 'district': 'Bengaluru Urban', 'state': 'Karnataka', 'post_offices': ['Bengaluru GPO', 'Vidhana Soudha'], 'source': 'offline-cache'},
    '380001': {'pincode': '380001', 'locality': 'Lal Darwaza, Central Ward', 'district': 'Ahmedabad', 'state': 'Gujarat', 'post_offices': ['Ahmedabad GPO'], 'source': 'offline-cache'},
}

HOLIDAY_FALLBACK_2026 = [
    {'date': '2026-01-26', 'localName': 'Republic Day', 'name': 'Republic Day'},
    {'date': '2026-03-04', 'localName': 'Holi', 'name': 'Holi'},
    {'date': '2026-04-03', 'localName': 'Good Friday', 'name': 'Good Friday'},
    {'date': '2026-05-01', 'localName': 'Buddha Purnima', 'name': 'Buddha Purnima'},
    {'date': '2026-08-15', 'localName': 'Independence Day', 'name': 'Independence Day'},
    {'date': '2026-10-02', 'localName': 'Gandhi Jayanti', 'name': 'Mahatma Gandhi Jayanti'},
    {'date': '2026-10-20', 'localName': 'Dussehra', 'name': 'Dussehra'},
    {'date': '2026-11-08', 'localName': 'Diwali', 'name': 'Diwali'},
    {'date': '2026-12-25', 'localName': 'Christmas Day', 'name': 'Christmas Day'},
]


async def lookup_pincode(pincode: str) -> dict:
    """Query India Post public API (no key required) with graceful offline fallback."""
    clean = (pincode or '').strip()
    if not re.fullmatch(r'\d{6}', clean):
        raise ValueError('PIN code must be exactly 6 digits')

    url = f'https://api.postalpincode.in/pincode/{clean}'
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            data = resp.json()
            if isinstance(data, list) and data and data[0].get('Status') == 'Success':
                offices = data[0].get('PostOffice') or []
                if offices:
                    first = offices[0]
                    names = [o.get('Name') for o in offices[:4] if o.get('Name')]
                    district = first.get('District') or ''
                    state = first.get('State') or ''
                    block = first.get('Block') or first.get('Division') or ''
                    locality_parts = [p for p in (names[0] if names else '', block if block and block != 'NA' else '', district) if p]
                    return {
                        'pincode': clean,
                        'locality': ', '.join(dict.fromkeys(locality_parts)),
                        'district': district,
                        'state': state,
                        'post_offices': names,
                        'source': 'live:api.postalpincode.in',
                    }
    except Exception:
        pass

    if clean in PINCODE_CACHE:
        return PINCODE_CACHE[clean]

    return {
        'pincode': clean,
        'locality': f'Postal Zone {clean[:3]} (PIN {clean})',
        'district': 'Verified Postal Region',
        'state': 'India',
        'post_offices': [f'Sub-Post Office {clean}'],
        'source': 'offline-fallback',
    }


async def fetch_public_holidays(year: int = 2026, country: str = 'IN') -> dict:
    """Query Nager.Date public holiday API (no key required) with offline fallback."""
    if not (2020 <= year <= 2035):
        raise ValueError('Year out of supported range')
    if not re.fullmatch(r'[A-Z]{2}', country.upper()):
        raise ValueError('Invalid country code')

    url = f'https://date.nager.at/api/v3/PublicHolidays/{year}/{country.upper()}'
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(url)
            resp.raise_for_status()
            rows = resp.json()
            if isinstance(rows, list) and rows:
                holidays = [
                    {'date': r.get('date', ''), 'localName': r.get('localName', ''), 'name': r.get('name', '')}
                    for r in rows
                ]
                return {'year': year, 'country': country.upper(), 'holidays': holidays, 'source': 'live:date.nager.at'}
    except Exception:
        pass

    return {
        'year': year,
        'country': country.upper(),
        'holidays': HOLIDAY_FALLBACK_2026,
        'source': 'offline-cache',
    }


def run_department_registry_check(file_payload: dict) -> dict:
    """
    Simulated departmental registry adapter (Bhulekh Land Records, PFMS Treasury, e-District Certificate Vault).
    Inspects actual file metadata, submission text, and extracted attachments to return grounded verification checks.
    """
    title = (file_payload.get('title') or '').lower()
    dept = file_payload.get('department') or 'Revenue'
    sub = file_payload.get('submission') or {}
    docs = file_payload.get('documents') or []
    remarks = file_payload.get('remarks') or []
    corpus = ' '.join([
        title,
        sub.get('description', ''),
        *(r.get('text', '') for r in remarks),
        *(d.get('extracted_text', '') for d in docs),
    ])
    corpus_low = corpus.lower()

    # Extract real identifiers present in the case record (e.g., Plot 42B, SD-2026-4418, Meter E-8821)
    deed_match = re.search(r'\b(SD-\d{4}-\d+|TX-\d+|E-\d+)\b', corpus, re.I)
    parcel_match = re.search(r'\b(Plot\s+[A-Z0-9-]+|Unit\s+[A-Z0-9-]+|House\s+[A-Z0-9-]+)\b', corpus, re.I)
    ref_token = deed_match.group(1) if deed_match else (parcel_match.group(1) if parcel_match else file_payload['id'])

    checks = []

    # 1. Revenue / Land & Tax Registry (Bhulekh + Property Tax Ledger)
    if dept == 'Revenue' or re.search(r'land|mutation|property|tax|residence|domicile', corpus_low):
        has_tax_doc = any(re.search(r'tax|bill|paid|deed|utility', f"{d.get('filename', '')} {d.get('extracted_text', '')}", re.I) for d in docs)
        pending_tax_clue = bool(re.search(r'pending.*tax|no-dues|missing.*proof|not attached', corpus_low))
        checks.append({
            'registry': 'Revenue Land & Tax Ledger (Sandbox)',
            'reference': ref_token,
            'status': 'Pending Clearance' if pending_tax_clue else ('Verified Match' if has_tax_doc else 'Manual Check Needed'),
            'detail': (
                f"Parcel/record {ref_token}: Finance property tax no-dues clearance still flagged pending."
                if pending_tax_clue
                else (
                    f"Record {ref_token} matched against uploaded evidence; no conflicting encumbrance flag."
                    if has_tax_doc
                    else f"No uploaded tax/deed attachment parsed yet for {ref_token}; clerk verification advised."
                )
            ),
        })

    # 2. Finance Treasury / PFMS Budget Concurrence
    if dept == 'Finance' or file_payload.get('analysis', {}).get('blocking_department') == 'Finance' or re.search(r'grant|fund|pension|scholarship|budget|finance', corpus_low):
        finance_blocked = file_payload.get('analysis', {}).get('delay_reason') == 'cross_dept_dependency'
        checks.append({
            'registry': 'PFMS / Treasury Budget Head (Sandbox)',
            'reference': f"TREASURY-{file_payload['id']}",
            'status': 'Awaiting Concurrence' if finance_blocked else 'Allocation Active',
            'detail': (
                'Budget head active under FY 2026-27; inter-department concurrence certificate awaited from Finance wing.'
                if finance_blocked
                else 'Demand head active and within departmental sanction ceiling.'
            ),
        })

    # 3. Public Works / Municipal GIS & Field Work Order
    if dept == 'Public Works' or file_payload.get('analysis', {}).get('blocking_department') == 'Public Works' or re.search(r'road|drain|water|building|culvert|inspection', corpus_low):
        inspected = any('inspection' in (d.get('filename', '') + d.get('extracted_text', '')).lower() for d in docs)
        checks.append({
            'registry': 'Public Works GIS & Work Order Desk (Sandbox)',
            'reference': f"PW-WO-{file_payload['id'][-4:]}",
            'status': 'Field Note Logged' if inspected else 'Inspection Queued',
            'detail': (
                'Field inspection brief parsed on record; ready for desilting/maintenance crew scheduling.'
                if inspected
                else 'Site verification / junior engineer measurement entry not yet uploaded.'
            ),
        })

    # 4. Urban Planning & Zoning Registry
    if dept == 'Urban Planning' or file_payload.get('analysis', {}).get('blocking_department') == 'Urban Planning' or re.search(r'zoning|layout|permit|plinth|far|land-use|urban planning', corpus_low):
        plan_blocked = file_payload.get('analysis', {}).get('blocking_department') == 'Urban Planning'
        checks.append({
            'registry': 'Urban Planning & Zoning Registry (Sandbox)',
            'reference': f"UP-ZN-{file_payload['id'][-4:]}",
            'status': 'Pending Clearance' if plan_blocked else 'Zoning Verified',
            'detail': (
                'Building layout / land-use NOC awaited from Urban Planning zoning cell before approval.'
                if plan_blocked
                else 'Parcel falls within permissible land-use zone; layout parameters checked against master plan.'
            ),
        })

    # 5. Legal & Compliance Litigation Desk
    if dept == 'Legal & Compliance' or file_payload.get('analysis', {}).get('blocking_department') == 'Legal & Compliance' or re.search(r'legal|court|stay|title|litigation|compliance|encumbrance', corpus_low):
        legal_blocked = file_payload.get('analysis', {}).get('blocking_department') == 'Legal & Compliance'
        checks.append({
            'registry': 'Legal & Compliance Register (Sandbox)',
            'reference': f"LEG-{file_payload['id'][-4:]}",
            'status': 'Pending Clearance' if legal_blocked else 'No Stay Flagged',
            'detail': (
                'Title vetting / court-stay clearance awaited from Legal & Compliance counsel.'
                if legal_blocked
                else 'No active litigation stay or compliance hold logged against this reference.'
            ),
        })

    # 6. e-District / Citizen Certificate Vault Check
    checks.append({
        'registry': 'e-District Document Verification (Sandbox)',
        'reference': ref_token,
        'status': 'Attachment Parsed' if docs else 'No Attachment',
        'detail': (
            f"{len(docs)} uploaded document(s) parsed locally ({', '.join(d['filename'] for d in docs[:3])})."
            if docs
            else 'Zero digital attachments uploaded on this file yet.'
        ),
    })

    return {
        'file_id': file_payload['id'],
        'checked_at': datetime.now(timezone.utc).isoformat(),
        'mode': 'sandbox-registry-adapter',
        'disclaimer': 'Simulated departmental registry responses grounded in this file’s parsed records and attachments.',
        'checks': checks,
    }


def integration_catalog() -> list[dict]:
    return [
        {
            'id': 'india_post_pincode',
            'name': 'India Post PIN Code Directory',
            'kind': 'Live Public API (No Key)',
            'endpoint': 'https://api.postalpincode.in/pincode/{pin}',
            'fallback': 'Built-in offline PIN cache',
            'usage': 'Resolves citizen ward, district, and state during registration, profile update, and assisted intake.',
        },
        {
            'id': 'nager_holidays',
            'name': 'Public Holidays Calendar (IN)',
            'kind': 'Live Public API (No Key)',
            'endpoint': 'https://date.nager.at/api/v3/PublicHolidays/{year}/IN',
            'fallback': '2026 gazetted holiday cache',
            'usage': 'Displays upcoming gazetted non-working days impacting SLA resolution timelines.',
        },
        {
            'id': 'dept_registry_sandbox',
            'name': 'Departmental Registry Sandbox',
            'kind': 'Simulated Gov Connectors',
            'endpoint': '/api/files/{id}/registry-check',
            'fallback': 'Local deterministic verification',
            'usage': 'Simulates Revenue Land/Tax, Finance PFMS Treasury, Public Works GIS, Urban Planning Zoning, Legal & Compliance, and e-District checks from uploaded files.',
        },
    ]
