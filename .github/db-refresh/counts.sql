select t.table_schema || '.' || t.table_name as tbl,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', t.table_schema, t.table_name), false, true, '')))[1]::text::bigint as n
from information_schema.tables t
where t.table_schema not in ('pg_catalog', 'information_schema') and t.table_type = 'BASE TABLE'
order by 1;
