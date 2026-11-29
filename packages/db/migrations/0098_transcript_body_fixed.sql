CREATE FUNCTION pages_refuse_transcript_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.type = 'transcript' AND (NEW.body_md, NEW.type) IS DISTINCT FROM (OLD.body_md, OLD.type) THEN
    RAISE EXCEPTION 'a transcript keeps the body and type it was written with'
      USING ERRCODE = '23514', CONSTRAINT = 'pages_transcript_body_fixed', TABLE = 'pages';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER pages_transcript_body_fixed BEFORE UPDATE ON pages FOR EACH ROW EXECUTE FUNCTION pages_refuse_transcript_change();
