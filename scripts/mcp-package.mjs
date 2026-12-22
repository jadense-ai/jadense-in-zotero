import JSZip from 'jszip'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'

export async function packageMcp(dir,version,date) {
  const stem='jadense-mcp-v'+version
  const checks=[]
  async function save(file,bytes) {
    await writeFile(path.join(dir,file),bytes)
    checks.push(createHash('sha256').update(bytes).digest('hex')+'  '+file)
  }
  const bridge=await readFile('scripts/mcp-bridge.mjs')
  const license=await readFile('LICENSE')
  const manifest={
    manifest_version:'0.3',name:'jadense-in-zotero',display_name:'Jadense in Zotero',
    version,description:'Read and organize authorized Zotero libraries through the local Jadense plugin.',
    author:{name:'Jadense'},license:'Apache-2.0',
    server:{type:'node',entry_point:'bridge.mjs',mcp_config:{command:'node',args:['${__dirname}/bridge.mjs'],
      env:{JADENSE_MCP_TOKEN:'${user_config.token}',JADENSE_MCP_PORT:'${user_config.port}'}}},
    user_config:{
      token:{type:'string',title:'Connection token',description:'Generate a separate Claude Desktop connection in Jadense settings.',required:true,sensitive:true},
      port:{type:'number',title:'Local port',description:'Same port as Jadense in Zotero.',required:true,default:28767,min:1024,max:65535},
    },
    tools_generated:true,
  }
  const extension=new JSZip()
  const options={date,createFolders:false}
  extension.file('manifest.json',JSON.stringify(manifest,null,2),options)
  extension.file('bridge.mjs',bridge,options)
  extension.file('LICENSE',license,options)
  const zip={type:'nodebuffer',compression:'DEFLATE',compressionOptions:{level:9}}
  await save(stem+'.mcpb',await extension.generateAsync(zip))
  await save(stem+'-stdio.mjs',bridge)
  const skills=new JSZip()
  const names=(await readdir('support/mcp-skills')).sort().filter(n=>n.startsWith('jadense-'))
  if (names.length!==6) throw new Error('Missing research workflows')
  for (const name of names) {
    const file=name+'/SKILL.md'
    skills.file(file,await readFile('support/mcp-skills/'+file),options)
  }
  skills.file('LICENSE',license,options)
  await save(stem+'-skills.zip',await skills.generateAsync(zip))
  await writeFile(path.join(dir,'MCP-SHA256SUMS'),checks.join('\n')+'\n')
}
