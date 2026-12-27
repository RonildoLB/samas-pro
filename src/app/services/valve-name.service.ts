import { Injectable } from '@angular/core';

const VALVE_NAMES_STORAGE_KEY = 'samas_nomes_valvulas';

@Injectable({ providedIn: 'root' })
export class ValveNameService {
  private names: Record<string, string> = {};

  constructor() {
    this.loadNames();
  }

  getName(nodeId: number, channel: number, defaultName: string): string {
    return this.names[this.key(nodeId, channel)] ?? defaultName;
  }

  setName(nodeId: number, channel: number, name: string): void {
    const key = this.key(nodeId, channel);
    const normalizedName = name.trim();
    if (normalizedName) this.names[key] = normalizedName;
    else delete this.names[key];

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(VALVE_NAMES_STORAGE_KEY, JSON.stringify(this.names));
    }
  }

  private key(nodeId: number, channel: number): string {
    return `${nodeId}:${channel}`;
  }

  private loadNames(): void {
    if (typeof localStorage === 'undefined') return;

    try {
      const stored = localStorage.getItem(VALVE_NAMES_STORAGE_KEY);
      if (stored === null) return;

      const names: unknown = JSON.parse(stored);
      if (
        typeof names !== 'object' ||
        names === null ||
        Array.isArray(names) ||
        Object.entries(names).some(([key, name]) =>
          !/^\d+:[1-4]$/.test(key) || typeof name !== 'string'
        )
      ) {
        console.error(`Os nomes das válvulas em ${VALVE_NAMES_STORAGE_KEY} têm um formato inválido.`);
        return;
      }

      this.names = names as Record<string, string>;
    } catch (error) {
      console.error(`Não foi possível ler os nomes das válvulas (${VALVE_NAMES_STORAGE_KEY}).`, error);
    }
  }
}
