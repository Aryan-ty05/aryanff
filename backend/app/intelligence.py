"""Local, explainable ML intelligence for duration anomaly detection and multi-source delay diagnosis."""
from datetime import datetime, timezone
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import IsolationForest

TRAINING = {
    'missing_info': [
        'missing documents applicant must submit certificate',
        'incomplete application required attachment absent',
        'awaiting applicant information address proof',
        'supporting document not provided clarification required',
        'resident certificate and identity proof missing from file',
        'applicant asked to upload income proof and affidavit',
        'incomplete form details awaiting citizen response',
        'required NOC and tax receipt not attached',
        'bank passbook copy and signature page omitted by petitioner',
        'claimant has not furnished death certificate or succession paper',
        'enclosed scan is illegible please resubmit clear copy of ID',
        'application lacks mandatory ward councillor endorsement letter',
        'missing electricity bill or rent agreement for domicile verification',
        'fee challan receipt not enclosed with renewal request',
        'photographs and witness particulars are absent in grievance filing',
        'pending submission of revised site plan and structural certificate',
        'applicant failed to attach previous assessment order copy',
        'clarification sought from citizen regarding parcel survey number',
        'birth certificate and school transfer record not uploaded yet',
        'medical reimbursement bills missing doctor counter signature',
        'cannot proceed until caste validity certificate is submitted',
        'khatiyan extract and sale deed photocopy not attached',
        'missing utility connection number and meter reading photo',
        'incomplete beneficiary details IFSC code not provided',
    ],
    'cross_dept_dependency': [
        'awaiting clearance from Revenue department',
        'pending response Finance department coordination',
        'dependency on Public Works approval clearance',
        'inter department input awaited from Revenue',
        'forwarded to Finance wing for budget concurrence',
        'waiting for technical report from Public Works division',
        'cross department verification pending with Revenue office',
        'joint inspection report awaited from Finance department',
        'referred to Public Works engineering cell for feasibility estimate',
        'no objection certificate requested from Revenue circle office',
        'treasury concurrence and fund release awaited from Finance',
        'municipal drainage wing input pending before final sanction',
        'inter-departmental committee review scheduled next week',
        'sent to district planning desk and Revenue tehsil for boundary check',
        'utility shifting estimate awaited from Public Works sub-division',
        'audit observation reply pending with Finance accounts branch',
        'land acquisition valuation awaited from Revenue collectorate',
        'referred to Finance department for grant allocation approval',
        'road cutting permission coordinated with Public Works authority',
        'awaiting joint survey report from Revenue and Public Works',
        'comments awaited from external department before processing',
        'budget head confirmation pending at Finance secretariat',
        'encroachment demarcation report requested from Revenue patwari',
        'structural safety clearance awaited from Public Works chief engineer',
        'building layout and zoning NOC awaited from Urban Planning department',
        'land-use conversion clearance pending with Urban Planning authority',
        'floor area ratio approval referred to Urban Planning cell',
        'title deed legal vetting awaited from Legal & Compliance department',
        'court stay verification pending with Legal & Compliance wing',
        'regulatory compliance opinion requested from Legal & Compliance office',
    ],
    'verification_pending': [
        'verification pending records under checking',
        'identity validation scrutiny in progress',
        'field inspection verification not completed',
        'checking original documents awaiting verification',
        'site survey and physical verification scheduled',
        'records matched against land registry under scrutiny',
        'background check and document authentication in progress',
        'awaiting clerk verification report on submitted records',
        'spot inspection assigned to junior inspector for ground report',
        'digital signature and QR authenticity check underway',
        'cross-checking census register and electoral roll entries',
        'applicant credentials under scrutiny at verification desk',
        'measurement book entries being audited against work order',
        'field visit pending to inspect waterlogging and drain blockage',
        'verifying mutation history and encumbrance records in archive',
        'biometric and Aadhaar demographic match under verification',
        'inspector dispatched for physical verification of premises',
        'scrutiny of uploaded attachments ongoing by dealing clerk',
        'checking eligibility criteria against beneficiary database',
        'preliminary fact-finding inquiry in progress at ward level',
        'verifying tax arrears and ledger reconciliation in register',
        'document genuineness confirmation awaited from issuing school',
        'physical verification of pothole location and road stretch pending',
        'record room file retrieval in progress for parity check',
    ],
    'delayed_approval': [
        'officer approval signature pending',
        'awaiting sign off approving authority',
        'approval delayed officer unavailable',
        'final authorization pending signature',
        'file queued on section officer desk for final order',
        'sanction order awaiting competent authority approval',
        'draft order prepared pending officer sign off',
        'final clearance awaiting senior officer review and signature',
        'put up for final sanction and digital signature by section officer',
        'pending administrative nod from approving head',
        'recommendation note submitted awaiting officer endorsement',
        'disbursement order ready on officer table for release signature',
        'approving official on official tour final order held up',
        'hearing concluded final speaking order awaiting officer signature',
        'file cleared all checks awaiting final approval stamp',
        'sanctioning authority review pending for final closure',
        'draft certificate generated awaiting officer authentication',
        'pending countersignature of competent officer for issue',
        'final decision awaiting officer sign-off in approval queue',
        'closure note placed before officer for formal approval',
        'tender sanction file pending final signature of authority',
        'pension payment order waiting for officer authorization',
        'final disposal delayed due to pending officer approval',
        'order sheet prepared awaiting competent officer signature',
    ],
    'no_delay_identified': [
        'documents received and processing normally on schedule',
        'routine intake completed without pending issues',
        'application logged and queued for standard processing',
        'all required records verified and moving as planned',
        'file received in order no bottleneck reported',
        'standard workflow progression within normal timeline',
        'initial screening complete ready for next desk',
        'citizen request acknowledged and assigned to dealing desk',
        'general inquiry logged for archival reference',
        'preliminary review finished smoothly without discrepancy',
        'case file indexed and routed to dealing assistant',
        'no objections raised during routine desk check',
        'submission acknowledged and within expected service window',
        'normal processing ongoing with complete paperwork',
        'file movement completed within target turnaround time',
        'standard desk registration done no action blocked',
        'all preliminary checklists marked complete on intake',
        'record updated and progressing normally through stage',
        'application accepted at counter without defects',
        'routine clerical entry finished smoothly',
    ],
}

STAGE_INDEX = {
    'Submission': 0,
    'Verification': 1,
    'Department Review': 2,
    'Officer Approval': 3,
    'Resolution': 4,
}

# Realistic right-skewed stage baseline durations (ratio = dwell / sla.max_hours, stage_index)
# Healthy files cluster around 0.15-0.65 of SLA with occasional tail up to ~0.82.
def _build_baseline_samples():
    rng = np.random.default_rng(42)
    samples = []
    for stage_idx in range(5):
        ratios = np.clip(rng.beta(2.2, 4.5, 160) * 0.95 + 0.03, 0.02, 0.84)
        for r in ratios:
            samples.append([float(r), float(stage_idx)])
    return np.array(samples)


texts = [t for group in TRAINING.values() for t in group]
labels = [k for k, v in TRAINING.items() for _ in v]
vectorizer = TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True, min_df=1)
classifier = LogisticRegression(C=8, max_iter=1000, random_state=42).fit(vectorizer.fit_transform(texts), labels)

baseline_X = _build_baseline_samples()
anomaly_model = IsolationForest(contamination=0.05, random_state=42).fit(baseline_X)

ACTIONS = {
    'missing_info': 'Request information',
    'cross_dept_dependency': 'Follow up',
    'verification_pending': 'Review',
    'delayed_approval': 'Escalate',
    'unclassified': 'Review',
}

REASON_URGENCY = {
    'delayed_approval': 8,
    'cross_dept_dependency': 6,
    'missing_info': 5,
    'verification_pending': 3,
    'unclassified': 0,
}


DEPARTMENT_PATTERNS = [
    ('Revenue', ('revenue',)),
    ('Finance', ('finance',)),
    ('Public Works', ('public works',)),
    ('Urban Planning', ('urban planning', 'town planning')),
    ('Legal & Compliance', ('legal & compliance', 'legal and compliance', 'legal department', 'legal wing', 'legal vetting')),
]


def _extract_departments(text_lower, exclude_dept=None):
    found = []
    for name, needles in DEPARTMENT_PATTERNS:
        if exclude_dept and name.lower() == exclude_dept.lower():
            continue
        if any(needle in text_lower for needle in needles):
            found.append(name)
    return found


def diagnose(text, title='', submission_text='', document_text='', stage='', exclude_dept=None):
    """Classify delay cause from remark text and optional multi-source context."""
    combined_parts = []
    if text and text.strip():
        # Repeat primary remark slightly to preserve priority over noisy background text
        combined_parts.append(text.strip())
        combined_parts.append(text.strip())
    if title and title.strip():
        combined_parts.append(title.strip())
    if submission_text and submission_text.strip():
        combined_parts.append(submission_text.strip()[:1200])
    if document_text and document_text.strip():
        combined_parts.append(document_text.strip()[:2000])

    full_text = ' '.join(combined_parts).strip()
    if not full_text:
        return 'unclassified', 0, None

    vector = vectorizer.transform([full_text])
    probs = classifier.predict_proba(vector)[0]
    classes = list(classifier.classes_)

    # Zero out internal normal-processing label unless it wins decisively
    best_idx = int(probs.argmax())
    best_label = str(classes[best_idx])
    confidence = float(probs[best_idx])

    if not vector.nnz or best_label == 'no_delay_identified' or confidence < 0.30:
        reason = 'unclassified'
        final_conf = 0
    else:
        reason = best_label
        final_conf = round(confidence, 2)

    departments = _extract_departments(full_text.lower(), exclude_dept=exclude_dept)
    return reason, final_conf, departments[0] if departments else None


def analyze(file, remark, sla, title='', submission_text='', document_text='', evidence_sources=None):
    dwell = max(0.0, (datetime.now(timezone.utc) - datetime.fromisoformat(file.entered_at)).total_seconds() / 3600)
    ratio = dwell / sla.max_hours
    stage_idx = float(STAGE_INDEX.get(file.stage, 1))
    # Baseline check: flag statistical duration anomaly only when duration is genuinely high (>= 80% of SLA)
    iso_pred = anomaly_model.predict([[ratio, stage_idx]])[0]
    anomaly = bool(iso_pred == -1 and ratio >= 0.80)

    stage_ratios = baseline_X[baseline_X[:, 1] == stage_idx][:, 0]
    percentile = int(round(np.mean(stage_ratios <= ratio) * 100))

    own_dept = file.department.name if getattr(file, 'department', None) else None
    reason, confidence, dependency = diagnose(
        remark,
        title=title or getattr(file, 'title', ''),
        submission_text=submission_text,
        document_text=document_text,
        stage=file.stage,
        exclude_dept=own_dept,
    )

    # Avoid attributing blocking dependency to the file's own department if mentioned trivially
    terminal = file.status in ('Resolved', 'Rejected')
    status = (
        file.status
        if terminal
        else 'Breached'
        if ratio >= 1
        else 'At risk'
        if dwell >= sla.warning_hours or anomaly
        else 'On track'
    )

    sla_factor = round(min(ratio, 2) * 30)
    impact_factor = {'Normal': 0, 'High': 12, 'Critical': 20}.get(file.impact, 0)
    anomaly_factor = int(anomaly) * 10
    stage_factor = {'Officer Approval': 10, 'Department Review': 5}.get(file.stage, 0)
    reason_factor = round(REASON_URGENCY.get(reason, 0) * (confidence or 0))

    score = (
        0
        if terminal
        else min(
            100,
            round(sla_factor + impact_factor + anomaly_factor + stage_factor + reason_factor),
        )
    )

    sources = evidence_sources or (['Latest staff remark'] if remark else ['Stage time records'])
    source_summary = ', '.join(sources)

    if ratio >= 1:
        time_note = f'This file has been in {file.stage} for {dwell:.1f} hours, past the {sla.max_hours:g}-hour limit'
    elif dwell >= sla.warning_hours:
        time_note = f'This file has been in {file.stage} for {dwell:.1f} hours and is nearing the {sla.max_hours:g}-hour limit'
    else:
        time_note = f'This file has spent {dwell:.1f} hours in {file.stage} (limit: {sla.max_hours:g} hours)'

    if anomaly:
        time_note += ' — taking much longer than usual for this stage.'
    else:
        time_note += '.'

    return dict(
        dwell_hours=round(dwell, 1),
        sla_hours=sla.max_hours,
        warning_hours=sla.warning_hours,
        status=status,
        priority_score=score,
        delay_reason=reason,
        confidence=confidence,
        blocking_department=dependency,
        anomaly=anomaly,
        stage_percentile=percentile,
        evidence_sources=sources,
        recommended_action=ACTIONS[reason],
        explanation=f'{time_note} Based on {source_summary}; please confirm before taking action.',
        model='TF-IDF + Logistic Regression / Stage Isolation Forest',
        score_factors={
            'sla': sla_factor,
            'impact': impact_factor,
            'anomaly': anomaly_factor,
            'stage': stage_factor,
            'reason_urgency': reason_factor,
        },
    )
