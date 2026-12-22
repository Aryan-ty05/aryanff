import os
from pathlib import Path
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

ROOT = Path(__file__).resolve().parents[2]
ROOT.joinpath('data').mkdir(exist_ok=True)

try:
    from dotenv import load_dotenv
    load_dotenv(ROOT / '.env', override=False)
except Exception:
    pass

def normalize_database_url(url):
    if url.startswith('postgres://'):
        return url.replace('postgres://', 'postgresql+psycopg://', 1)
    if url.startswith('postgresql://'):
        return url.replace('postgresql://', 'postgresql+psycopg://', 1)
    return url

database_url = normalize_database_url(os.getenv('DATABASE_URL', f'sqlite:///{ROOT / "data" / "fileflow.db"}'))
is_sqlite = database_url.startswith('sqlite:')
connect_args = {'check_same_thread': False} if is_sqlite else {}
engine_kwargs = {'connect_args': connect_args, 'pool_pre_ping': True}
if not is_sqlite:
    engine_kwargs['pool_recycle'] = 240
engine = create_engine(database_url, **engine_kwargs)
@event.listens_for(engine, 'connect')
def foreign_keys(connection, _):
    if engine.dialect.name == 'sqlite':
        connection.execute('PRAGMA foreign_keys=ON')
Session = sessionmaker(engine, expire_on_commit=False)
class Base(DeclarativeBase):
    pass
def ensure_schema():
    """Apply additive column migrations safely on supported databases."""
    with engine.begin() as conn:
        tables = inspect(conn).get_table_names()
        if 'file_movement_history' not in tables:
            return
        cols = {column['name'] for column in inspect(conn).get_columns('file_movement_history')}
        if 'note' not in cols:
            conn.execute(text("ALTER TABLE file_movement_history ADD COLUMN note TEXT DEFAULT ''"))
def get_db():
    with Session() as db:
        yield db
