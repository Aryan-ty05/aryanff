from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Float, Boolean, ForeignKey, Text, UniqueConstraint
from .db import Base

def now(): return datetime.now(timezone.utc).isoformat()
class Department(Base):
    __tablename__='departments'
    id=Column(Integer,primary_key=True); name=Column(String,unique=True)
class User(Base):
    __tablename__='users'
    id=Column(Integer,primary_key=True); name=Column(String); email=Column(String,unique=True); password=Column(String); role=Column(String); department_id=Column(Integer,ForeignKey('departments.id')); active=Column(Boolean,default=True)
class UserSession(Base):
    __tablename__='user_sessions'
    token_hash=Column(String,primary_key=True); user_id=Column(Integer,ForeignKey('users.id'),nullable=False,index=True); expires_at=Column(Float,nullable=False,index=True)
class Application(Base):
    __tablename__='applications'
    id=Column(Integer,primary_key=True); citizen_ref=Column(String); created_at=Column(String,default=now)
class File(Base):
    __tablename__='files'
    id=Column(String,primary_key=True); title=Column(String); application_id=Column(Integer,ForeignKey('applications.id')); department_id=Column(Integer,ForeignKey('departments.id')); stage=Column(String); entered_at=Column(String); impact=Column(String,default='Normal'); status=Column(String,default='Active')
class Movement(Base):
    __tablename__='file_movement_history'
    id=Column(Integer,primary_key=True); file_id=Column(String,ForeignKey('files.id')); from_stage=Column(String); to_stage=Column(String); entered_at=Column(String); exited_at=Column(String); actor_id=Column(Integer,ForeignKey('users.id')); note=Column(Text,default='')
class Remark(Base):
    __tablename__='remarks'
    id=Column(Integer,primary_key=True); file_id=Column(String,ForeignKey('files.id')); author_id=Column(Integer,ForeignKey('users.id')); text=Column(Text); created_at=Column(String,default=now)
class SLA(Base):
    __tablename__='sla_rules'
    __table_args__=(UniqueConstraint('department_id','stage'),)
    id=Column(Integer,primary_key=True); department_id=Column(Integer,ForeignKey('departments.id')); stage=Column(String); max_hours=Column(Float); warning_hours=Column(Float)
class Analysis(Base):
    __tablename__='ai_analysis'
    id=Column(Integer,primary_key=True); file_id=Column(String,ForeignKey('files.id'),unique=True); result=Column(Text); created_at=Column(String,default=now)
class PendingAction(Base):
    __tablename__='pending_actions'
    id=Column(Integer,primary_key=True); file_id=Column(String,ForeignKey('files.id')); recommended_action=Column(String); officer_decision=Column(String); note=Column(Text); status=Column(String); actor_id=Column(Integer,ForeignKey('users.id')); created_at=Column(String,default=now)
class Alert(Base):
    __tablename__='alerts'
    id=Column(Integer,primary_key=True); file_id=Column(String,ForeignKey('files.id')); severity=Column(String); is_active=Column(Boolean,default=True); created_at=Column(String,default=now); cleared_at=Column(String)
class Escalation(Base):
    __tablename__='escalations'
    id=Column(Integer,primary_key=True); action_id=Column(Integer,ForeignKey('pending_actions.id')); department_id=Column(Integer,ForeignKey('departments.id')); created_at=Column(String,default=now)
class Audit(Base):
    __tablename__='audit_logs'
    id=Column(Integer,primary_key=True); user_id=Column(Integer,ForeignKey('users.id')); action_type=Column(String); entity_ref=Column(String); detail=Column(Text); timestamp=Column(String,default=now)

class CitizenProfile(Base):
    __tablename__='citizen_profiles'
    user_id=Column(Integer,ForeignKey('users.id'),primary_key=True)
    phone=Column(String,default=''); locality=Column(String,default='')

class Submission(Base):
    """Links citizen-facing intake to the existing staff file, without altering legacy rows."""
    __tablename__='citizen_submissions'
    id=Column(Integer,primary_key=True)
    file_id=Column(String,ForeignKey('files.id'),unique=True,nullable=False)
    citizen_id=Column(Integer,ForeignKey('users.id'),nullable=True,index=True)
    submitted_by=Column(Integer,ForeignKey('users.id'),nullable=False)
    kind=Column(String,nullable=False); channel=Column(String,nullable=False)
    applicant_name=Column(String,nullable=False); phone=Column(String,default='')
    description=Column(Text,nullable=False)
    receipt_hash=Column(String,nullable=True)
    created_at=Column(String,default=now)

class PublicUpdate(Base):
    __tablename__='public_updates'
    id=Column(Integer,primary_key=True)
    file_id=Column(String,ForeignKey('files.id'),nullable=False,index=True)
    author_id=Column(Integer,ForeignKey('users.id'),nullable=False)
    author_kind=Column(String,nullable=False)
    text=Column(Text,nullable=False); created_at=Column(String,default=now)

class FileDocument(Base):
    __tablename__='file_documents'
    id=Column(Integer,primary_key=True)
    file_id=Column(String,ForeignKey('files.id'),nullable=False,index=True)
    filename=Column(String,nullable=False)
    content_type=Column(String,default='application/octet-stream')
    size_bytes=Column(Integer,default=0)
    storage_path=Column(String,nullable=False)
    extracted_text=Column(Text,default='')
    extraction_method=Column(String,default='none')
    uploaded_by=Column(Integer,ForeignKey('users.id'),nullable=True)
    uploader_role=Column(String,default='staff')
    is_public=Column(Boolean,default=True)
    created_at=Column(String,default=now)

class AppSetting(Base):
    __tablename__='app_settings'
    key=Column(String,primary_key=True)
    value=Column(Text,default='')
    updated_at=Column(String,default=now)

class ClearanceRequest(Base):
    """Actionable inter-department clearance ticket linked to an owning file."""
    __tablename__='clearance_requests'
    id=Column(Integer,primary_key=True)
    file_id=Column(String,ForeignKey('files.id'),nullable=False,index=True)
    from_department_id=Column(Integer,ForeignKey('departments.id'),nullable=False)
    to_department_id=Column(Integer,ForeignKey('departments.id'),nullable=False,index=True)
    requested_by=Column(Integer,ForeignKey('users.id'),nullable=False)
    request_note=Column(Text,nullable=False)
    status=Column(String,default='Pending',index=True)
    response_note=Column(Text,default='')
    responded_by=Column(Integer,ForeignKey('users.id'),nullable=True)
    created_at=Column(String,default=now)
    responded_at=Column(String,nullable=True)
