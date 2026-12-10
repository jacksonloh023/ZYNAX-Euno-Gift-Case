"use client";

import {useState} from "react";
import "./gift-pickup.css";

type Player = {id: string; name: string; gift: number | null};
type Props = {
  finished: boolean;
  players: Player[];
  pickups?: Record<string, number>;
  busy: boolean;
  onChange: (playerId: string, gift: number, collected: boolean) => void;
};

export function GiftPickupChecklist({finished, players, pickups, busy, onChange}: Props) {
  const [search, setSearch] = useState("");
  const owners = players.filter((player): player is Player & {gift: number} => player.gift !== null);
  const collected = owners.filter(player => pickups?.[player.id] === player.gift).length;
  const query = search.trim().toLowerCase();
  const giftQuery = /^#?\s*(\d+)$/.exec(query);
  const visible = owners.filter(player =>
    player.name.toLowerCase().includes(query) || (giftQuery && player.gift === Number(giftQuery[1]))
  );

  return (
    <section className="gift-pickup" aria-labelledby="gift-pickup-title">
      <header className="pickup-header">
        <h2 id="gift-pickup-title">Gift pickup checklist</h2>
        {finished && <p className="pickup-count" role="status">{collected} of {owners.length} collected</p>}
      </header>
      {finished ? <>
        <label className="field pickup-search">
          <span>Search by name or gift number</span>
          <input type="search" placeholder="Name or #07" value={search}
            onChange={event => setSearch(event.target.value)} />
        </label>
        {visible.length ? <ul className="pickup-list">
          {visible.map(player => {
            const giftLabel = "#" + String(player.gift).padStart(2, "0");
            const checked = pickups?.[player.id] === player.gift;
            return (
              <li key={player.id} data-player-id={player.id} data-collected={checked}>
                <span className="pickup-gift" aria-label={"Gift " + giftLabel}>{giftLabel}</span>
                <strong className="pickup-name">{player.name}</strong>
                <label className="pickup-mark">
                  <input type="checkbox" aria-label={`Gift ${giftLabel} collected by ${player.name}`}
                    checked={checked} disabled={busy}
                    onChange={event => onChange(player.id, player.gift, event.target.checked)} />
                  <span>{checked ? "Collected" : "Mark collected"}</span>
                </label>
              </li>
            );
          })}
        </ul> : <p role="status">{owners.length ? "No gifts match your search." : "There are no assigned gifts to collect."}</p>}
      </> : <p>Gift pickup opens after you confirm final ownership.</p>}
    </section>
  );
}
