import { Routes, Route } from "react-router-dom";
import App from "./App";
import MyDecksPage from "./pages/MyDecksPage.tsx";
import LobbyPage from "./pages/LobbyPage.tsx";
import MultiplayerPage from "./pages/MultiplayerPage.tsx";
import OnlineGamePage from "./pages/OnlineGamePage.tsx";
import SoloSetupPage from "./pages/SoloSetupPage";
import SoloTablePage from "./pages/SoloTablePage";
import HelpPage from "./pages/HelpPage.tsx";
import ArchiveLayout from "./components/ArchiveLayout";
import CardLibraryPage from "./pages/CardLibraryPage";
import ProfilePage from "./pages/ProfilePage";
import PublicDecksPage from "./pages/PublicDecksPage";
import PublicProfilePage from "./pages/PublicProfilePage";
import AdminDashboardPage from "./pages/AdminDashboardPage";
import TournamentsPage from "./pages/TournamentsPage";
import TournamentPage from "./pages/TournamentPage";
import TournamentTablePage from "./pages/TournamentTablePage";

export default function AppRoutes() {
  return (
    <Routes>
      <Route element={<ArchiveLayout />}>
        <Route path="/admin" element={<AdminDashboardPage />} />
        <Route path="/" element={<App />} />
        <Route path="/my-decks" element={<MyDecksPage />} />
        <Route path="/public-decks" element={<PublicDecksPage />} />
        <Route path="/players/:playerId" element={<PublicProfilePage />} />
        <Route path="/cards" element={<CardLibraryPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/profile/edit" element={<ProfilePage editing />} />
        <Route path="/multiplayer" element={<MultiplayerPage />} />
        <Route path="/solo" element={<SoloSetupPage />} />
        <Route path="/tournaments" element={<TournamentsPage />} />
        <Route path="/tournaments/:id" element={<TournamentPage />} />
        <Route path="/lobby" element={<LobbyPage />} />
        <Route path="/lobby/:code" element={<LobbyPage />} />
      </Route>
      <Route path="/game" element={<OnlineGamePage />} />
      <Route path="/game/:code" element={<OnlineGamePage />} />
      <Route path="/solo/game" element={<SoloTablePage />} />
      <Route path="/tournaments/:id/matches/:matchId" element={<TournamentTablePage />} />
    </Routes>
  );
}
