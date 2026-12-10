export type GameNoticeContent = {
  id: string;
  kind: "turn" | "rolling" | "result" | "verdict" | "swap";
  actor: string;
  title: string;
  detail?: string;
  roll?: number;
};

type Props = {
  notice: GameNoticeContent | null;
  projector?: boolean;
  onDismiss: () => void;
};

export function GameNotice({notice, projector = false, onDismiss}: Props) {
  return (
    <div className="game-notice-layer" data-projector={projector || undefined}>
      <div className={notice ? "game-notice" : undefined} data-kind={notice?.kind}>
        <div role="status" aria-live="polite" aria-atomic="true">
          {notice && (
            <div key={notice.id} className="game-notice-message">
              {notice.roll !== undefined && (
                <div className="game-notice-result" data-notice-roll={notice.roll}>
                  <span>Roll</span><strong>{notice.roll}</strong>
                </div>
              )}
              <div className="game-notice-text">
                <span className="game-notice-actor">{notice.actor}</span>
                <strong className="game-notice-title">{notice.title}</strong>
                {notice.detail && <p>{notice.detail}</p>}
              </div>
            </div>
          )}
        </div>
        {notice && (
          <button className="game-notice-dismiss" type="button" aria-label="Dismiss notification" onClick={onDismiss}>
            <span aria-hidden="true">×</span>
          </button>
        )}
      </div>
    </div>
  );
}
