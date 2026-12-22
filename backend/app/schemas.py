from datetime import datetime, timezone
from typing import Literal
from pydantic import BaseModel, Field, field_validator, model_validator

STAGES=['Submission','Verification','Department Review','Officer Approval','Resolution']
Stage=Literal['Submission','Verification','Department Review','Officer Approval','Resolution']
class Login(BaseModel):
    email:str; password:str
class DocumentUploadInput(BaseModel):
    filename:str=Field(min_length=1,max_length=200)
    content_type:str=Field(default='application/octet-stream',max_length=120)
    content_base64:str=Field(min_length=4,max_length=8000000)
    is_public:bool=True
class FileInput(BaseModel):
    id:str=Field(pattern=r'^GOV-\d{4}-\d{4,8}$')
    title:str=Field(min_length=3,max_length=160)
    department_id:int
    stage:Stage='Submission'
    entered_at:datetime
    impact:Literal['Normal','High','Critical']='Normal'
    remark:str=Field(default='',max_length=2000)
    documents:list[DocumentUploadInput]=Field(default_factory=list,max_length=5)
    @field_validator('entered_at')
    @classmethod
    def valid_time(cls,v):
        if v.tzinfo is None: raise ValueError('Timestamp must include timezone')
        if v>datetime.now(timezone.utc): raise ValueError('Timestamp cannot be in the future')
        return v
class RemarkInput(BaseModel):
    text:str=Field(min_length=3,max_length=2000)
class MoveInput(BaseModel):
    stage:Stage
    note:str=Field(min_length=3,max_length=2000)
class RejectInput(BaseModel):
    note:str=Field(min_length=5,max_length=2000)
class ActionInput(BaseModel):
    action:Literal['Follow up','Request information','Review','Escalate','Dismiss recommendation']
    note:str=Field(min_length=5,max_length=2000)
class SLAInput(BaseModel):
    max_hours:float=Field(gt=0,le=8760)
    warning_hours:float=Field(gt=0)
    @model_validator(mode='after')
    def limits(self):
        if self.warning_hours>=self.max_hours: raise ValueError('Warning must be below maximum hours')
        return self
class UserInput(BaseModel):
    name:str=Field(min_length=2,max_length=100)
    email:str=Field(pattern=r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
    password:str=Field(min_length=8,max_length=100)
    role:Literal['officer','clerk','monitor','admin','citizen']
    department_id:int|None=None
class UserUpdateInput(BaseModel):
    role:Literal['officer','clerk','monitor','admin','citizen']
    department_id:int|None=None
class AIQuestionInput(BaseModel):
    question:str=Field(min_length=3,max_length=600)
class ClearanceRequestInput(BaseModel):
    to_department_id:int
    note:str=Field(min_length=5,max_length=1000)
class ClearanceResponseInput(BaseModel):
    status:Literal['Cleared','Returned']
    response_note:str=Field(min_length=3,max_length=1000)
    documents:list[DocumentUploadInput]=Field(default_factory=list,max_length=3)
class AIConfigInput(BaseModel):
    provider:Literal['auto','local','gemini','openai','ollama']
    gemini_api_key:str|None=Field(default=None,max_length=256)
    clear_gemini_api_key:bool=False
    gemini_model:str|None=Field(default=None,max_length=100)
    openai_api_key:str|None=Field(default=None,max_length=256)
    clear_openai_api_key:bool=False
    openai_base_url:str|None=Field(default=None,max_length=300)
    openai_model:str|None=Field(default=None,max_length=100)
    ollama_base_url:str|None=Field(default=None,max_length=300)
    ollama_model:str|None=Field(default=None,max_length=100)
    @field_validator('openai_base_url','ollama_base_url')
    @classmethod
    def valid_url(cls,v):
        if v is None: return v
        clean=v.strip()
        if clean and not clean.startswith(('http://','https://')):
            raise ValueError('URL must start with http:// or https://')
        return clean.rstrip('/')
