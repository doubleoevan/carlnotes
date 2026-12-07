"""The database engine and the session factory."""
import os

from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

engine = create_async_engine(os.environ["DATABASE_URL"], pool_size=10)
SessionFactory = async_sessionmaker(engine, expire_on_commit=False)
