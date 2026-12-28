import type { Plugin } from "vite";

export function packageDir(id: string): string | undefined;
export function licences(): { main: Plugin; worker: Plugin };
