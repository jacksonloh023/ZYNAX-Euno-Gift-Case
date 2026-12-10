import { Client } from '@neondatabase/serverless';
import { readFile } from 'node:fs/promises';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL is missing');
const client=new Client({connectionString:process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL});
try {
  await client.connect();
  await client.query(await readFile(new URL('../db/schema.sql',import.meta.url),'utf8'));
} finally { await client.end(); }
console.log('Postgres game table and transactional revision notifications are ready.');
