export const clients=['ChatGPT Desktop / Codex','Claude Code','Claude Desktop','Cursor','Cherry Studio','stdio']
export const endpoint=(port:number)=>'http://127.0.0.1:'+port+'/mcp'
/** The generated examples contain no secret. Only the separate one-time
 * credential field has a copy action for the bearer value. */
export function configuration(client:string,port:number) {
  const url=endpoint(port)
  const variable='JADENSE_MCP_TOKEN'
  if(client===clients[0]) return '[mcp_servers.jadense]\nurl = "'+url+'"\nbearer_token_env_var = "'+variable+'"'
  if(client==='Claude Desktop') return 'Jadense .mcpb\nPort = '+port
  if(client==='stdio') return 'node /path/to/jadense-mcp-stdio.mjs\nJADENSE_MCP_PORT='+port+'\nJADENSE_MCP_TOKEN'
  if(client==='Cherry Studio') return 'Streamable HTTP\n'+url+'\nAuthorization: Bearer <TOKEN>'
  const auth=client==='Claude Code'?'Bearer ${JADENSE_MCP_TOKEN}':'Bearer ${env:JADENSE_MCP_TOKEN}'
  return JSON.stringify({mcpServers:{jadense:{...(client==='Claude Code'?{type:'http'}:{}),url,headers:{Authorization:auth}}}},null,2)
}
