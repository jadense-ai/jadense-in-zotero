# 开发期 arXiv 官方元数据核验；显式运行才联网，演示运行不引用此脚本。
param([switch]$Refresh)
$ErrorActionPreference = 'Stop'
$ids = @('2005.11401','2004.04906','2002.08909','2007.01282','2112.04426','2208.03299','2212.10509','2305.06983','2310.11511','2401.15884','2401.18059','2309.15217','2309.01431','2311.09476','2307.03172','2312.10997','1706.03762','1810.04805','1910.10683','2005.14165','2106.09685','2305.14314','2201.11903','2203.11171','2305.10601','2001.08361','2302.13971','2307.09288','2309.16609','2312.11805','2203.02155','2305.18290','2103.00020','2010.11929','2006.11239','2112.10752')
$target = Join-Path $PSScriptRoot '../src/literature-tracking/demo-sources.json'
if (!$Refresh) {
  $data = Get-Content -LiteralPath $target -Raw | ConvertFrom-Json
  if ($data.papers.Count -ne 36 -or @($data.papers.id | Sort-Object -Unique).Count -ne 36) { throw 'Expected 36 distinct papers' }
  $data.papers | Select-Object id,title,published
  exit
}
$uri = 'https://export.arxiv.org/api/query?id_list=' + ($ids -join ',') + '&max_results=36'
[xml]$feed = (Invoke-WebRequest -Uri $uri -TimeoutSec 90).Content
$papers = foreach ($id in $ids) {
  $entry = $feed.feed.entry | Where-Object { ([string]$_.id) -match ('/abs/' + [regex]::Escape($id) + 'v\d+$') }
  if (!$entry) { throw "arXiv entry missing: $id" }
  $version = ([string]$entry.id) -replace '^.*/abs/',''
  [ordered]@{ id=$id; version=$version; title=([string]$entry.title -replace '\s+',' ').Trim(); authors=@($entry.author | ForEach-Object { [string]$_.name }); abstract=([string]$entry.summary -replace '\s+',' ').Trim(); published=[string]$entry.published; updated=[string]$entry.updated; journal=[string]$entry.journal_ref; doi=[string]$entry.doi; url="https://arxiv.org/abs/$version"; pdf="https://arxiv.org/pdf/$version" }
}
[ordered]@{ verifiedAt=[DateTime]::UtcNow.ToString('o'); source=$uri; method='Official arXiv Atom metadata: id, version, title, all authors, submission/update dates and abstract'; papers=@($papers) } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $target -Encoding utf8
$papers | ForEach-Object { Write-Output ("$($_.id) $($_.title)`n$($_.abstract)`n") }
