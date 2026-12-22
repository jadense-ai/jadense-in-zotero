/** Assemble a reproducible offline model package on a connected machine.
 * An existing directory may be supplied instead of downloading the pinned files.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import JSZip from 'jszip'
import manifest from '../src/mcp/semantic/model.json' with { type: 'json' }

const { values } = parseArgs({ options:{
  source:{type:'string'}, output:{type:'string',default:'reports/performance/jadense-minilm'}, mirror:{type:'boolean'},
} })
const output = path.resolve(values.output)
const base = values.mirror ?
  'https://modelscope.cn/models/' + manifest.model + '/resolve/master/' :
  'https://huggingface.co/' + manifest.model + '/resolve/' + manifest.revision + '/'
const zip = new JSZip()
const digest = data => createHash('sha256').update(data).digest('hex')
const add = async (name,bytes) => {
  try { await writeFile(path.join(output,name),bytes,{flag:'wx'}) }
  catch (e) {
    if (e.code !== 'EEXIST' || digest(bytes) !== digest(await readFile(path.join(output,name)))) throw e
  }
  zip.file(name,bytes,{date:new Date('2000-01-01T00:00:00.000Z')})
}
await mkdir(output,{recursive:true})
for (const part of manifest.files) {
  const name = path.basename(part.path)
  let data
  if (values.source) data = await readFile(path.join(values.source,name))
  else {
    const response = await fetch(base+part.path,{credentials:'omit',signal:AbortSignal.timeout(1200000)})
    if (!response.ok || Number(response.headers.get('content-length')) > part.bytes) throw new Error('Failed to fetch '+name)
    const reader = response.body.getReader()
    data = Buffer.alloc(part.bytes)
    let offset = 0
    while (true) {
      const {done,value} = await reader.read()
      if (done) break
      data.set(value,offset)
      offset+=value.length
    }
    if (offset!==part.bytes) throw new Error('Truncated download '+name)
  }
  if (data.length !== part.bytes || digest(data) !== part.sha256) throw new Error('Failed verification '+name)
  await add(name,data)
}
for (const [name,file] of [
  ['model.json','src/mcp/semantic/model.json'],
  ['NOTICE.md','support/mcp-semantic/NOTICE.md'],
  ['Apache-2.0.txt','LICENSE'],
]) await add(name,(await readFile(file,'utf8')).replaceAll('\r\n','\n'))

const bytes = await zip.generateAsync({type:'nodebuffer',compression:'STORE'})
const name = path.basename(output)+'.zip'
const sum = digest(bytes)+'  '+ name +'\n'
for (const [target,value] of [[output+'.zip',bytes],[output+'.zip.sha256',sum]]) {
  try { await writeFile(target,value,{flag:'wx'}) }
  catch (e) {
    if (e.code!=='EEXIST' || digest(value)!==digest(await readFile(target))) throw e
  }
}
console.log(sum.trim())
