"use client";
/**
 * Plain English: the home page. If you're logged in, it shows Genie (chat +
 * cart + orders). If not, it shows the login / sign-up screen.
 */
import { useCallback, useEffect, useState } from "react";
import AuthScreen from "@/components/AuthScreen";
import GenieApp from "@/components/GenieApp";
import type { PublicProfile } from "@/components/types";

export default function Home() {
  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/me", { cache: "no-store" });
      setProfile(res.ok ? (await res.json()).profile : null);
    } catch {
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  if (loading) return <div className="splash">Loading Twiggy Genie…</div>;
  if (!profile) return <AuthScreen onLoggedIn={setProfile} />;
  return <GenieApp profile={profile} onProfileChange={setProfile} onLogout={() => setProfile(null)} />;
}
