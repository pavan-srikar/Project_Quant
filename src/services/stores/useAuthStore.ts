import { create } from "zustand";
import { api } from "../api.ts";
import { wsClient } from "../ws.ts";
import type { User } from "../schemas.ts";

export interface AuthState {
  user: User | null;
  demoLogin: () => Promise<void>;
}

function safeParseStoredUser(): User | null {
  try {
    const raw = localStorage.getItem("user");
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export const useAuthStore = create<AuthState>((set) => ({
  user: safeParseStoredUser(),

  demoLogin: async () => {
    localStorage.removeItem("active_account");
    localStorage.setItem("theme", "dark");
    const data = await api.demoLogin();
    localStorage.setItem("user", JSON.stringify(data.user));
    set({ user: data.user });
    wsClient.connect(data.accessToken);
  },
}));
