CREATE TABLE IF NOT EXISTS game_store (
  key text PRIMARY KEY,
  revision integer NOT NULL,
  state text NOT NULL,
  auth text NOT NULL,
  history text NOT NULL
);
-- The signal contains no names, cards, answers, invitations, or session data.
-- PostgreSQL delivers NOTIFY only when the row transaction has committed.
CREATE OR REPLACE FUNCTION notify_euno_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM pg_notify('euno_game', json_build_object('key', NEW.key, 'revision', NEW.revision)::text);
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER euno_revision_changed
AFTER INSERT OR UPDATE ON game_store
FOR EACH ROW EXECUTE FUNCTION notify_euno_revision();
