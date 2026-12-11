import pg from 'pg';
import type { RootDatabase } from '../../apps/api/src/shared/db';

// This cluster belongs to the local supervisor. Each application migrates its own database.
export async function filehubDatabase(db:RootDatabase, port:number, password:string) {
  if (process.env.NODE_ENV !== 'development' || !/^[a-zA-Z0-9_-]{32,}$/.test(password))
    throw new Error('Birleşik demo veritabanı ayarları geçersiz.');
  const client=await db.$client.connect();
  try {
    const {rows:[owner]}=await client.query("select current_user as owner, current_database() as db, inet_server_port() as port, current_setting('data_directory') as directory");
    const path=await import('node:path');
    if (owner.owner!=='portal_local' || owner.db!=='postgres' || owner.port!==port ||
       path.relative(path.resolve(process.env.PORTAL_DATA_DIR!,'postgres'),path.resolve(owner.directory))!=='')
      throw new Error('Birleşik demo için beklenen yerel küme bulunamadı.');
    await client.query('select pg_advisory_lock(4310005)');
    try {
      if (!(await client.query("select 1 from pg_roles where rolname='filehub_demo'")).rowCount)
        await client.query('CREATE ROLE filehub_demo LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB PASSWORD '+pg.escapeLiteral(password));
      if (!(await client.query("select 1 from pg_database where datname='meditech_demo'")).rowCount)
        await client.query('CREATE DATABASE meditech_demo OWNER filehub_demo');
      // Revoke default public access to the portal database in this isolated demo cluster only.
      await client.query('REVOKE CONNECT ON DATABASE postgres FROM PUBLIC');
      await client.query('REVOKE CONNECT ON DATABASE meditech_demo FROM PUBLIC');
    } finally {await client.query('select pg_advisory_unlock(4310005)');}
    return 'postgresql://filehub_demo:'+password+'@127.0.0.1:'+port+'/meditech_demo?schema=public';
  } finally {client.release();}
}
