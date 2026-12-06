-- Existing card budgets are already structured facts. Preserve them without parsing chat text.
UPDATE agent_conversations c
JOIN (
 SELECT conversation_id,budget FROM (
  SELECT d.conversation_id,d.budget,
   ROW_NUMBER() OVER(PARTITION BY d.conversation_id ORDER BY card.created_at DESC,card.id DESC) AS position
  FROM agent_cards card JOIN agent_drafts d ON d.id=card.draft_id
  WHERE d.constraints_version=0
 ) ranked WHERE position=1
) legacy ON legacy.conversation_id=c.id
SET c.budget=legacy.budget
WHERE c.constraints_version=0 AND c.budget IS NULL AND legacy.budget IS NOT NULL;
