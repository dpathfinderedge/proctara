import { Prisma } from "../generated/prisma/client.js";

// Match String.trim() in the exam runtime, independently of database locale.
const blankCharacters =
  "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

// The grade item index identifies the published question. Its ordinal in the
// array identifies the shuffled response slot. No response values leave SQL.
export function questionPage(
  organizationId: string,
  versionId: string,
  instructor: boolean,
  search: string,
  pagination: Prisma.Sql,
) {
  const prompt = instructor
    ? Prisma.sql`question->>'prompt'`
    : Prisma.sql`NULL::text`;
  return Prisma.sql`
  published AS (
    SELECT ordinal::int AS number, question->>'type' AS type, ${prompt} AS prompt
    FROM "AssessmentVersion" v
    CROSS JOIN LATERAL jsonb_array_elements(v.questions) WITH ORDINALITY AS q(question,ordinal)
    WHERE v."organizationId"=${organizationId} AND v.id=${versionId}
      AND EXISTS (SELECT 1 FROM best WHERE "versionId"=v.id)
  ),
  selected AS (
    SELECT * FROM published
    WHERE strpos(lower(concat('Q',number,' ',prompt)),lower(${search}))>0
    ORDER BY number ${pagination}
  ),
  responses AS (
    SELECT s.number, (i.item->>'awarded')::numeric AS awarded,
           (i.item->>'maximum')::numeric AS maximum,
           e.answers->((i.slot-1)::text) AS answer
    FROM best b
    JOIN "ExamAttempt" e ON e.id=b.id AND e."organizationId"=${organizationId}
    JOIN "AttemptGrade" g ON g."attemptId"=e.id AND g."organizationId"=e."organizationId"
    CROSS JOIN LATERAL jsonb_array_elements(g.breakdown->'items') WITH ORDINALITY AS i(item,slot)
    JOIN selected s ON s.number=(i.item->>'index')::int+1
    WHERE b.points IS NOT NULL
  ),
  outcomes AS (
    SELECT number,count(*)::int AS graded,
      (count(*) FILTER (WHERE CASE jsonb_typeof(answer)
        WHEN 'string' THEN btrim(answer#>>'{}',${blankCharacters})<>''
        WHEN 'array' THEN jsonb_array_length(answer)>0
        ELSE false END))::int AS answered,
      (count(*) FILTER (WHERE awarded=maximum))::int AS full,
      (count(*) FILTER (WHERE awarded>0 AND awarded<maximum))::int AS partial,
      (count(*) FILTER (WHERE awarded=0))::int AS zero,
      round(avg(100*awarded/maximum),2)::float8 AS average
    FROM responses GROUP BY number
  ),
  page AS (
    SELECT s.*,coalesce(o.answered,0) AS answered,
      coalesce(o.graded-o.answered,0) AS omitted, coalesce(o.full,0) AS full,
      coalesce(o.partial,0) AS partial, coalesce(o.zero,0) AS zero, o.average
    FROM selected s LEFT JOIN outcomes o USING(number) ORDER BY s.number
  )`;
}
