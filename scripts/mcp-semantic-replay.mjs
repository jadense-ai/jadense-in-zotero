import { copyFile, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { corpus } from './mcp-semantic-corpus.mjs'

const read = async file=>JSON.parse(await readFile(file,'utf8'))
function check(value) {
  if (!value) throw new Error('Expected an isolated, completed synthetic semantic benchmark')
}
async function temporary(dir,pattern) {
  const absolute=await realpath(dir)
  check(absolute===path.resolve(dir) && path.dirname(absolute)===await realpath(tmpdir()) && pattern.test(path.basename(absolute)))
  return absolute
}
async function copyRecords(from,to) {
  for (const name of ['jadense-mcp.sqlite','jadense-mcp.sqlite-wal','semantic-smoke.json']) {
    const file=path.join(from,name)
    try {
      check(await realpath(file)===file)
      await copyFile(file,path.join(to,name))
    } catch(error) {
      if (name.endsWith('-wal') && error.code==='ENOENT') continue
      throw error
    }
  }
}

/** Called after the test host exits, before its second boot clears the test index. */
export async function saveSemanticCheckpoint(source,config) {
  check(config.semanticOffline && config.mcpOnly && config.semanticFixture?.titles.length===10000)
  const target=await mkdtemp(path.join(tmpdir(),'jadense-semantic-replay-'))
  await copyRecords(config.profileDir,target)
  await writeFile(path.join(target,'checkpoint.json'),JSON.stringify({source,count:10000}))
  console.log('Synthetic semantic checkpoint '+target)
}

/** Rebuild a fresh test profile. The authorized data-directory identity is deliberately unchanged. */
export async function replaySemanticCheckpoint(dir,profileDir,port) {
  const snapshot=await temporary(dir,/^jadense-semantic-replay-[a-zA-Z0-9]{6}$/)
  const metadata=await read(path.join(snapshot,'checkpoint.json'))
  const root=await temporary(metadata.source,/^jadense-zotero-research-smoke-[a-zA-Z0-9]{6}$/)
  const dataDir=await realpath(path.join(root,'data'))
  const config=await read(path.join(root,'profile','smoke-config.json'))
  const report=await read(path.join(root,'research-report.json'))
  const titles=corpus(10000)
  check(metadata.count===titles.length && config.mcpOnly && config.semanticOffline && config.mcpPort===port &&
    config.dataDir===dataDir && dataDir===path.join(root,'data') && config.resuming && report.state==='passed' &&
    report.checks.includes('index-cleared') && report.benchmark?.semantic?.length===100 &&
    JSON.stringify(config.semanticFixture?.titles)===JSON.stringify(titles))
  const {fixture,keys}=await read(path.join(snapshot,'semantic-smoke.json'))
  check(fixture.length===titles.length && keys.length===3)
  const library=path.join(dataDir,'zotero.sqlite')
  check(await realpath(library)===library)
  const {DatabaseSync}=await import('node:sqlite')
  const db=new DatabaseSync(library,{readOnly:true})
  try {
    check(db.prepare('SELECT COUNT(*) AS n FROM items').get().n===10006 &&
      db.prepare('SELECT COUNT(*) AS n FROM itemAttachments').get().n===3)
    const items=db.prepare(`SELECT i.key,v.value
      FROM items i JOIN itemData d USING (itemID)
      JOIN fields f USING (fieldID) JOIN itemDataValues v USING (valueID)
      WHERE f.fieldName = 'title'`).all()
    const byKey=new Map(items.map(r=>[r.key,r.value]))
    const controls=['Cancer treatment with immunotherapy','太阳能电池的光电转换效率','Methods for measuring rainfall']
    check(titles.every((title,i)=>byKey.get(fixture[i])===title) && controls.every((title,i)=>byKey.get(keys[i])===title))
  } finally { db.close() }
  await copyRecords(snapshot,profileDir)
  return dataDir
}
