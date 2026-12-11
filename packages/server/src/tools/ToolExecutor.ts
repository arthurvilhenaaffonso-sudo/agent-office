import { exec } from 'child_process';
import fs from 'fs/promises';
import path from 'path';
import { tavily, type TavilyClient, type TavilySearchResponse } from '@tavily/core';

export interface ToolResult {
    success: boolean;
    output: string;
    error?: string;
}

export class ToolExecutor {
    private tavilyClient: TavilyClient | null = null;
    private outputsDir: string;

    constructor(outputsDir?: string) {
        this.outputsDir = outputsDir || path.resolve(process.cwd(), 'outputs');
    }

    public getOutputsDir(): string {
        return this.outputsDir;
    }

    private getTavilyClient(): TavilyClient | null {
        if (this.tavilyClient) return this.tavilyClient;
        const apiKey = process.env.TAVILY_API_KEY;
        if (apiKey) {
            this.tavilyClient = tavily({ apiKey });
            return this.tavilyClient;
        }
        return null;
    }

    async execute(toolName: string, params: any = {}): Promise<ToolResult> {
        switch (toolName) {
            case 'code_execute':
                return this.executeCode(params.code, params.language || 'javascript');
            case 'web_search':
                return this.webSearch(params.query || '');
            case 'write_note':
                return this.writeNote(params.content || '', params.title);
            case 'read_file':
                return this.readFile(params.path || '');
            case 'list_outputs':
                return this.listOutputs();
            case 'read_output':
                return this.readOutput(params.filename || '');
            case 'compliance_audit':
                return this.complianceAudit(params);
            case 'scaffold_site':
                return this.scaffoldSite(params.slug || 'demo-site', params.html || '');
            default:
                return { success: false, output: '', error: `Unknown tool: ${toolName}` };
        }
    }

    private sanitizeSlug(raw: string): string {
        return (raw || 'note')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9-_]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 60) || 'note';
    }

    private executeCode(code: string, language: string): Promise<ToolResult> {
        return new Promise((resolve) => {
            if (language !== 'javascript' && language !== 'js') {
                resolve({ success: false, output: '', error: 'Only JavaScript is supported for sandboxed execution.' });
                return;
            }

            const wrappedCode = `
                const __timeout = setTimeout(() => { process.exit(1); }, 5000);
                try {
                    const result = (function() { ${code} })();
                    if (result !== undefined) console.log(JSON.stringify(result));
                    clearTimeout(__timeout);
                } catch(e) {
                    console.error(e.message);
                    clearTimeout(__timeout);
                    process.exit(1);
                }
            `;

            exec(`node -e "${wrappedCode.replace(/"/g, '\\"')}"`, { timeout: 6000 }, (error, stdout, stderr) => {
                if (error) {
                    resolve({ success: false, output: stderr || error.message, error: error.message });
                } else {
                    resolve({ success: true, output: stdout.trim() });
                }
            });
        });
    }

    private async webSearch(query: string): Promise<ToolResult> {
        if (!query.trim()) {
            return { success: false, output: '', error: 'Search query is required.' };
        }
        const client = this.getTavilyClient();
        if (client) {
            return this.webSearchTavily(query, client);
        }
        return this.webSearchDuckDuckGo(query);
    }

    private async webSearchTavily(query: string, client: TavilyClient): Promise<ToolResult> {
        try {
            const response = await client.search(query, { maxResults: 5 });

            const results = (response.results || [])
                .map((r: TavilySearchResponse['results'][number]) => `${r.title}: ${r.content}`)
                .join('\n\n');

            const output = results
                ? `Results:\n${results}`
                : `No results for "${query}".`;

            return { success: true, output };
        } catch (e: any) {
            return { success: false, output: '', error: `Tavily search failed: ${e.message}` };
        }
    }

    private async webSearchDuckDuckGo(query: string): Promise<ToolResult> {
        try {
            const encoded = encodeURIComponent(query);
            const res = await fetch(`https://api.duckduckgo.com/?q=${encoded}&format=json&no_html=1`);
            const data = await res.json();

            const abstract = data.Abstract || data.AbstractText || '';
            const relatedTopics = (data.RelatedTopics || []).slice(0, 3).map((t: any) => t.Text || '').join('; ');

            const output = abstract
                ? `Result: ${abstract}`
                : relatedTopics
                    ? `Related: ${relatedTopics}`
                    : `No direct results for "${query}".`;

            return { success: true, output };
        } catch (e: any) {
            return { success: false, output: '', error: `Search failed: ${e.message}` };
        }
    }

    private async writeNote(content: string, title?: string): Promise<ToolResult> {
        try {
            await fs.mkdir(this.outputsDir, { recursive: true });
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            const slug = this.sanitizeSlug(title || content.slice(0, 40));
            const filename = `${timestamp}_${slug}.md`;
            const filePath = path.join(this.outputsDir, filename);
            const body = title ? `# ${title}\n\n${content}\n` : `${content}\n`;
            await fs.writeFile(filePath, body, 'utf-8');
            console.log(`[ToolExecutor] Deliverable saved: ${filename}`);
            return { success: true, output: `Entrega salva em outputs/${filename}` };
        } catch (e: any) {
            return { success: false, output: '', error: `Failed to save note: ${e.message}` };
        }
    }

    private async listOutputs(): Promise<ToolResult> {
        try {
            await fs.mkdir(this.outputsDir, { recursive: true });
            const files = (await fs.readdir(this.outputsDir)).sort().reverse();
            if (files.length === 0) {
                return { success: true, output: 'Nenhuma entrega salva em outputs/ ainda.' };
            }
            return { success: true, output: `Entregas em outputs/ (${files.length}):\n${files.slice(0, 30).join('\n')}` };
        } catch (e: any) {
            return { success: false, output: '', error: e.message };
        }
    }

    private async readOutput(filename: string): Promise<ToolResult> {
        try {
            if (!filename || filename.includes('..') || filename.includes('/') || filename.includes('\\')) {
                return { success: false, output: '', error: 'Invalid filename.' };
            }
            const filePath = path.join(this.outputsDir, filename);
            const content = await fs.readFile(filePath, 'utf-8');
            return { success: true, output: content.slice(0, 4000) };
        } catch (e: any) {
            return { success: false, output: '', error: e.message };
        }
    }

    private async readFile(filePath: string): Promise<ToolResult> {
        try {
            if (filePath.includes('..') || filePath.startsWith('/')) {
                return { success: false, output: '', error: 'Path traversal not allowed.' };
            }
            const content = await fs.readFile(filePath, 'utf-8');
            return { success: true, output: content.slice(0, 2000) };
        } catch (e: any) {
            return { success: false, output: '', error: e.message };
        }
    }

    /**
     * Deterministic YouTube SEO & Compliance Audit based on @chrisdelazeri's playbook.
     */
    private async complianceAudit(params: {
        title?: string;
        description?: string;
        script?: string;
        madeForKids?: boolean;
    }): Promise<ToolResult> {
        const title = String(params.title || '');
        const description = String(params.description || '');
        const script = String(params.script || '');
        const madeForKids = Boolean(params.madeForKids);

        const issues: string[] = [];
        const warnings: string[] = [];

        // 1. SEO: No pipe touching keyword ("|keyword" breaks search)
        if (/\|[A-Za-zÀ-ÿ0-9]/.test(title) || /[A-Za-zÀ-ÿ0-9]\|/.test(title)) {
            issues.push('Título contém barra "|" colada em palavra (quebra SEO de busca). Use espaços ou remova a barra.');
        }

        // 2. Description 1st line check
        const firstLine = description.split('\n')[0]?.trim() || '';
        if (!firstLine) {
            issues.push('Descrição vazia: a keyword long-tail deve aparecer naturalmente na 1ª linha.');
        }

        // 3. Made for Kids strict safety check
        if (madeForKids) {
            const riskyKidsPattern = /(😱|😨|💀|pular no sof[aá]|cair no buraco|buraco|fogo|faca|choque|perigo|assustador|monstro|terror)/i;
            const match = (title + ' ' + description + ' ' + script).match(riskyKidsPattern);
            if (match) {
                issues.push(`Risco Made for Kids detectado ("${match[0]}"): remova qualquer cena perigosa/imitável, elemento assustador ou emoji de susto.`);
            }
        }

        // 4. Copyright risk check
        if (/(biblioteca do youtube|sem copyright da internet|royalty free download)/i.test(script + ' ' + description)) {
            issues.push('Risco de copyright: use apenas músicas geradas em plano pago (Suno/Mureka) e SFX licenciados/CapCut.');
        }

        // 5. Repetitive / compilation check against existing outputs
        try {
            await fs.mkdir(this.outputsDir, { recursive: true });
            const existing = await fs.readdir(this.outputsDir);
            const slug = this.sanitizeSlug(title);
            const similar = existing.filter(f => slug.length > 8 && f.includes(slug.slice(0, 15)));
            if (similar.length > 0) {
                warnings.push(`Possível repetição de tema/título com entrega anterior: ${similar.join(', ')} (mantenha <50% repetitivo).`);
            }
        } catch {
            // ignore dir errors
        }

        if (/compila[cç][aã]o|melhores momentos|cortes/i.test(title)) {
            warnings.push('Alerta: compilações/cortes em excesso (>50% do canal) causam desmonetização por conteúdo repetitivo.');
        }

        const status = issues.length === 0 ? 'PASS' : 'FAIL';
        const report = [
            `STATUS: ${status}`,
            `Erros bloqueantes (${issues.length}): ${issues.length ? '\n- ' + issues.join('\n- ') : 'Nenhum'}`,
            `Alertas (${warnings.length}): ${warnings.length ? '\n- ' + warnings.join('\n- ') : 'Nenhum'}`,
        ].join('\n');

        return { success: true, output: report };
    }

    /**
     * Generates a ready-to-deploy static site for Cloudflare Pages (0-cost hosting).
     */
    private async scaffoldSite(slug: string, html: string): Promise<ToolResult> {
        try {
            const safeSlug = this.sanitizeSlug(slug);
            const siteDir = path.join(this.outputsDir, 'sites', safeSlug);
            await fs.mkdir(siteDir, { recursive: true });
            const filePath = path.join(siteDir, 'index.html');
            const content = html && html.trim().length > 20
                ? html
                : `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${safeSlug}</title></head><body><h1>${safeSlug}</h1></body></html>`;
            await fs.writeFile(filePath, content, 'utf-8');
            return {
                success: true,
                output: `Site gerado em outputs/sites/${safeSlug}/index.html (pronto para deploy gratuito no Cloudflare Pages).`,
            };
        } catch (e: any) {
            return { success: false, output: '', error: `Failed to scaffold site: ${e.message}` };
        }
    }
}
