"use client";

import Link from "next/link";
import { BookOpen, LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useEffect, useRef } from "react";
import { authClient } from "@/lib/auth-client";
import { notify } from "@/lib/notify";

interface Props {
  authConfigured: boolean;
  isAdmin: boolean;
  onLoginIntroOpen: () => void;
  onSessionChange: () => void;
}

export function MemberHeader({ authConfigured, isAdmin, onLoginIntroOpen, onSessionChange }: Props) {
  const { data: session, isPending } = authClient.useSession();
  const profile = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function dismiss(event: Event) {
      const menu = profile.current;
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
    }
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, []);

  useEffect(() => {
    if (session?.user) onSessionChange();
  }, [session?.user?.id, onSessionChange]);

  async function handleSignOut() {
    const result = await authClient.signOut();
    if (result.error) return notify.error("로그아웃에 실패했습니다.");
    onSessionChange();
    notify.success("로그아웃했습니다.");
  }

  if (isPending) return <div className="member-auth-skeleton" />;

  const user = session?.user;
  return (
    <div className="member-auth">
      {!user && (
        <button
          className="member-login"
          type="button"
          disabled={!authConfigured}
          aria-label="Google 로그인 안내 열기"
          title={authConfigured ? "Google 로그인" : "Google 로그인 환경 변수를 설정해 주세요"}
          onClick={onLoginIntroOpen}
        >
          <img src="/icons/google.png" alt="" />
        </button>
      )}
      <details key={user?.id} ref={profile} className={user ? "member-profile" : "member-profile member-guest"}
        onKeyDown={event => {
          if (event.key !== "Escape" || !event.currentTarget.open) return;
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }}>
        <summary aria-label="프로필 메뉴" title="프로필 메뉴">
          <span className="member-avatar">
            {user?.image ? <img src={user.image} alt="" referrerPolicy="no-referrer" /> : <UserRound size={15} />}
          </span>
        </summary>
        <div className="member-profile-menu">
          {user ? <>
            <p>{user.email}</p>
            {isAdmin ? <Link href="/admin"><ShieldCheck size={14} /> 관리자 콘솔</Link> :
              <Link className="member-desktop-guide" href="/guide"><BookOpen size={14} /> 1분 체험 가이드</Link>}
            <button type="button" onClick={handleSignOut}><LogOut size={14} /> 로그아웃</button>
          </> : (
            <button type="button" disabled={!authConfigured} onClick={() => {
              if (profile.current) profile.current.open = false;
              onLoginIntroOpen();
            }}>
              <img src="/icons/google.png" width={16} height={16} alt="" /> Google 로그인
            </button>
          )}
          <Link className="member-mobile-guide" href="/guide"><BookOpen size={16} /> 이용 가이드</Link>
        </div>
      </details>
    </div>
  );
}
