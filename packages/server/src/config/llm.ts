import fs from 'fs';
import path from 'path';
import { InferenceAdapter } from '@agent-office/core';
import { OllamaAdapter, OpenAICompatibleAdapter } from '@agent-office/adapters';

export type AgentMode = 'on_demand' | 'autonomous';

export type CoreProvider = 'openai' | 'ollama' | 'gaia' | 'anthropic' | 'custom';

export interface LLMRuntimeConfig {
    provider: string;
    coreProvider: CoreProvider;
    model: string;
    baseUrl: string;
    mode: AgentMode;
    thinkIntervalMs: number;
    adapter: InferenceAdapter;
}

/**
 * Lightweight zero-dependency .env loader (checks repo root and server package dir).
 */
export function loadEnvFiles(): void {
    const candidates = [
        path.resolve(process.cwd(), '.env'),
        path.resolve(process.cwd(), '../../.env'),
        path.resolve(__dirname, '../../../../.env'),
    ];

    for (const envPath of candidates) {
        if (!fs.existsSync(envPath)) continue;
        const raw = fs.readFileSync(envPath, 'utf-8');
        for (const line of raw.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const eqIdx = trimmed.indexOf('=');
            if (eqIdx === -1) continue;
            const key = trimmed.slice(0, eqIdx).trim();
            let val = trimmed.slice(eqIdx + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
            }
            if (!(key in process.env)) {
                process.env[key] = val;
            }
        }
        break;
    }
}

const PROVIDER_DEFAULTS: Record<string, { baseUrl: string; model: string }> = {
    gemini: {
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-3.5-flash-lite',
    },
    openrouter: {
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'google/gemini-2.5-flash',
    },
    groq: {
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
    },
    openai: {
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
    },
    ollama: {
        baseUrl: 'http://localhost:11434',
        model: 'llama3.2:latest',
    },
};

export function createLLMRuntimeConfig(): LLMRuntimeConfig {
    loadEnvFiles();

    const provider = (process.env.LLM_PROVIDER || 'ollama').toLowerCase();
    const defaults = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.ollama;

    const baseUrl = process.env.LLM_BASE_URL || defaults.baseUrl;
    const model = process.env.LLM_MODEL || defaults.model;
    const apiKey = process.env.LLM_API_KEY || process.env.GEMINI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || '';
    const mode: AgentMode = (process.env.AGENT_MODE || 'on_demand').toLowerCase() === 'autonomous'
        ? 'autonomous'
        : 'on_demand';
    const thinkIntervalMs = Number(process.env.AGENT_THINK_INTERVAL_MS || 15000);

    let adapter: InferenceAdapter;
    if (provider === 'ollama') {
        adapter = new OllamaAdapter(baseUrl);
    } else {
        if (!apiKey) {
            console.warn(`[LLMConfig] Warning: LLM_PROVIDER="${provider}" selected, but no LLM_API_KEY was found in .env or environment.`);
        }
        adapter = new OpenAICompatibleAdapter(baseUrl, apiKey, provider);
    }

    const coreProvider: CoreProvider =
        provider === 'ollama' ? 'ollama' :
            provider === 'openai' ? 'openai' :
                provider === 'anthropic' ? 'anthropic' :
                    provider === 'gaia' ? 'gaia' : 'custom';

    console.log(`[LLMConfig] Provider=${provider} | Model=${model} | Mode=${mode} | BaseURL=${baseUrl}`);

    return {
        provider,
        coreProvider,
        model,
        baseUrl,
        mode,
        thinkIntervalMs,
        adapter,
    };
}
