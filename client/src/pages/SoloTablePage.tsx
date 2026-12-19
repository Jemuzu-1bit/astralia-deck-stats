import { useEffect, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import type { SoloDeck } from "../../../server/soloRoom.js";
import type { SoloGame } from "../services/soloGame";
import OnlineGamePage from "./OnlineGamePage";
import styles from "./LobbyPage.module.scss";

export default function SoloTablePage() {
  const { state } = useLocation();
  const decks = state?.decks as [SoloDeck, SoloDeck] | undefined;
  const [game, setGame] = useState<SoloGame>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!decks) return;
    let active = true;
    void import("../services/soloGame").then(({ SoloGame }) => SoloGame.create(decks)).then(match => {
      if (active) setGame(match);
    }).catch(caught => {
      if (active) setError(caught instanceof Error ? caught.message : "Could not start the solo match.");
    });
    return () => { active = false; };
  }, [decks]);

  if (!decks) return <Navigate to="/solo" replace />;
  if (game) return <OnlineGamePage soloGame={game} />;
  return <main className={styles.root}>
    {error ? <p className={styles.error} role="alert">{error}</p> : <p role="status">Preparing the solo table…</p>}
    <p className={styles.returnLink}><Link to="/solo">Back to deck selection</Link></p>
  </main>;
}
