CREATE FUNCTION chat_filings_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a chat filing is kept as it was recorded'
    USING ERRCODE = '23514', CONSTRAINT = 'chat_filings_append_only', TABLE = 'chat_filings';
END
$$;
--> statement-breakpoint
CREATE TRIGGER chat_filings_append_only BEFORE UPDATE OR DELETE ON chat_filings FOR EACH ROW EXECUTE FUNCTION chat_filings_refuse_change();
--> statement-breakpoint
CREATE TRIGGER chat_filings_no_truncate BEFORE TRUNCATE ON chat_filings FOR EACH STATEMENT EXECUTE FUNCTION chat_filings_refuse_change();
--> statement-breakpoint
CREATE FUNCTION channel_checks_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a channel check is kept as it was recorded'
    USING ERRCODE = '23514', CONSTRAINT = 'channel_checks_append_only', TABLE = 'channel_checks';
END
$$;
--> statement-breakpoint
CREATE TRIGGER channel_checks_append_only BEFORE UPDATE OR DELETE ON channel_checks FOR EACH ROW EXECUTE FUNCTION channel_checks_refuse_change();
--> statement-breakpoint
CREATE TRIGGER channel_checks_no_truncate BEFORE TRUNCATE ON channel_checks FOR EACH STATEMENT EXECUTE FUNCTION channel_checks_refuse_change();
--> statement-breakpoint
CREATE FUNCTION task_origins_refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'a task origin is kept as it was recorded'
    USING ERRCODE = '23514', CONSTRAINT = 'task_origins_append_only', TABLE = 'task_origins';
END
$$;
--> statement-breakpoint
CREATE TRIGGER task_origins_append_only BEFORE UPDATE OR DELETE ON task_origins FOR EACH ROW EXECUTE FUNCTION task_origins_refuse_change();
--> statement-breakpoint
CREATE TRIGGER task_origins_no_truncate BEFORE TRUNCATE ON task_origins FOR EACH STATEMENT EXECUTE FUNCTION task_origins_refuse_change();
--> statement-breakpoint
CREATE FUNCTION meeting_link_suggestions_refuse_settled_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.state IN ('accepted', 'rejected', 'undone')
    OR (OLD.state = 'applied' AND NEW.state <> 'undone') THEN
    RAISE EXCEPTION 'a decided link suggestion is kept as it was decided'
      USING ERRCODE = '23514', CONSTRAINT = 'meeting_link_suggestions_settled', TABLE = 'meeting_link_suggestions';
  END IF;
  IF (NEW.meeting_page_id, NEW.entity_page_id, NEW.proposed_by, NEW.confidence_bp, NEW.why, NEW.request_id)
    IS DISTINCT FROM (OLD.meeting_page_id, OLD.entity_page_id, OLD.proposed_by, OLD.confidence_bp, OLD.why, OLD.request_id) THEN
    RAISE EXCEPTION 'a link suggestion keeps what was proposed and by whom'
      USING ERRCODE = '23514', CONSTRAINT = 'meeting_link_suggestions_settled', TABLE = 'meeting_link_suggestions';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER meeting_link_suggestions_settled BEFORE UPDATE OR DELETE ON meeting_link_suggestions FOR EACH ROW EXECUTE FUNCTION meeting_link_suggestions_refuse_settled_change();
--> statement-breakpoint
CREATE FUNCTION meeting_recordings_refuse_stored_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state = 'stored' AND (TG_OP = 'DELETE' OR (NEW.state, NEW.r2_key, NEW.sha256, NEW.bytes)
    IS DISTINCT FROM (OLD.state, OLD.r2_key, OLD.sha256, OLD.bytes)) THEN
    RAISE EXCEPTION 'a stored recording is kept as it was stored'
      USING ERRCODE = '23514', CONSTRAINT = 'meeting_recordings_stored', TABLE = 'meeting_recordings';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER meeting_recordings_stored BEFORE UPDATE OR DELETE ON meeting_recordings FOR EACH ROW EXECUTE FUNCTION meeting_recordings_refuse_stored_change();
