import { useEffect, useState } from "react";
import { ZERO_MARGIN_MANIFEST } from "./lib/cards";
import { navigateTo, parseLocation, type ParsedRoute, type RouteName } from "./lib/router";
import { CardsPage } from "./routes/CardsPage";
import { DecksPage } from "./routes/DecksPage";
import { PlayPage } from "./routes/PlayPage";
import { RulesPage } from "./routes/RulesPage";
import { StartersPage } from "./routes/StartersPage";

const NAV_ITEMS: Array<{ route: RouteName; label: string }> = [
  { route: "rules", label: "RULES" },
  { route: "cards", label: "CARDS (120)" },
  { route: "starters", label: "STARTERS (8)" },
  { route: "decks", label: "DECKS" },
  { route: "play", label: "PLAY" },
];

export function App() {
  const [parsed, setParsed] = useState<ParsedRoute>(() => parseLocation());

  useEffect(() => {
    const sync = () => setParsed(parseLocation());
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, []);

  const handleNav = (route: RouteName) => {
    navigateTo(route);
    setParsed({
      route,
      replayParam: null,
      deckParam: null,
      puzzleParam: null,
      starterParam: null,
    });
  };

  const isPlayRoute = parsed.route === "play";

  return (
    <div className={`app-shell ${isPlayRoute ? "app-shell-play" : ""}`}>
      {!isPlayRoute && (
        <header className="top-nav">
          <div
            className="brand"
            onClick={() => handleNav("rules")}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") handleNav("rules");
            }}
          >
            <div className="brand-mark">KL</div>
            <div>
              <div className="brand-title">KARMAN LINE</div>
              <div className="brand-sub">ZERO MARGIN // 100KM ORBITAL TELEMETRY</div>
            </div>
          </div>

          <nav className="nav-links" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.route}
                type="button"
                className={`nav-btn ${parsed.route === item.route ? "active" : ""}`}
                onClick={() => handleNav(item.route)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="telemetry-pill" title={`mechHash: ${ZERO_MARGIN_MANIFEST.mechHash}`}>
            <span className="telemetry-dot" />
            <span>{ZERO_MARGIN_MANIFEST.setId}</span>
          </div>
        </header>
      )}

      <main className={`main-container ${isPlayRoute ? "main-container-play" : ""}`}>
        {parsed.route === "rules" && <RulesPage />}
        {parsed.route === "cards" && <CardsPage />}
        {parsed.route === "starters" && <StartersPage initialDeckId={parsed.starterParam} />}
        {parsed.route === "decks" && <DecksPage initialDeckParam={parsed.deckParam} />}
        {parsed.route === "play" && (
          <PlayPage
            replayParam={parsed.replayParam}
            puzzleParam={parsed.puzzleParam}
            onNavigate={handleNav}
          />
        )}
      </main>
    </div>
  );
}
