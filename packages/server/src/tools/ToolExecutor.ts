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
            case 'search_local_leads':
                return this.searchLocalLeads(params);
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

    /**
     * Nationwide Brazil local business lead finder (0-cost OpenStreetMap Overpass API,
     * with optional Google Places API upgrade when GOOGLE_PLACES_API_KEY is set).
     * Scores each business (0-100) by likelihood of needing/buying a website.
     */
    private async searchLocalLeads(params: {
        niche?: string;
        city?: string;
        limit?: number;
        onlyWithoutWebsite?: boolean;
    }): Promise<ToolResult> {
        const niche = String(params.niche || 'dentista').trim();
        const city = String(params.city || 'Curitiba').trim();
        const limit = Math.min(50, Math.max(5, Number(params.limit || 20)));
        const onlyWithoutWebsite = params.onlyWithoutWebsite !== false;

        try {
            let leads: Array<{
                name: string;
                phone: string;
                whatsappLink: string;
                address: string;
                website: string;
                social: string;
                rating?: string;
                score: number;
                reason: string;
            }> = [];

            const googleKey = process.env.GOOGLE_PLACES_API_KEY;
            if (googleKey) {
                leads = await this.fetchLeadsGooglePlaces(niche, city, googleKey, onlyWithoutWebsite);
            } else {
                leads = await this.fetchLeadsOpenStreetMap(niche, city, onlyWithoutWebsite);
            }

            // Sort by highest buyer probability score first
            leads.sort((a, b) => b.score - a.score);
            const topLeads = leads.slice(0, limit);

            if (topLeads.length === 0) {
                return {
                    success: true,
                    output: `Nenhum lead encontrado para "${niche}" em "${city}" com os filtros atuais. Tente outra cidade maior (ex.: São Paulo, Curitiba, Campinas, Belo Horizonte) ou outro nicho (dentista, estetica, clinica, advogado, veterinario, oficina).`,
                };
            }

            // Save Markdown + CSV reports to outputs/
            await fs.mkdir(this.outputsDir, { recursive: true });
            const baseSlug = `leads_${this.sanitizeSlug(niche)}_${this.sanitizeSlug(city)}`;
            const mdFile = `${baseSlug}.md`;
            const csvFile = `${baseSlug}.csv`;

            const mdLines = [
                `# Leads Qualificados — ${niche} em ${city} (Sem Site)`,
                ``,
                `> Fonte: ${googleKey ? 'Google Places API' : 'OpenStreetMap (Grátis — Brasil inteiro)'} | Total filtrado: **${topLeads.length}** de ${leads.length} negócios`,
                ``,
                `| Score | Negócio | Telefone / WhatsApp | Endereço | Sinal / Motivo |`,
                `| :---: | :--- | :--- | :--- | :--- |`,
                ...topLeads.map(l => {
                    const contact = l.whatsappLink ? `[${l.phone}](${l.whatsappLink})` : (l.phone || '—');
                    return `| **${l.score}/100** | ${l.name} | ${contact} | ${l.address || city} | ${l.reason} |`;
                }),
                ``,
            ];
            await fs.writeFile(path.join(this.outputsDir, mdFile), mdLines.join('\n'), 'utf-8');

            const csvEscape = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
            const csvLines = [
                'score,nome,telefone,whatsapp_link,endereco,social,motivo',
                ...topLeads.map(l => [
                    l.score,
                    csvEscape(l.name),
                    csvEscape(l.phone),
                    csvEscape(l.whatsappLink),
                    csvEscape(l.address),
                    csvEscape(l.social),
                    csvEscape(l.reason),
                ].join(',')),
            ];
            await fs.writeFile(path.join(this.outputsDir, csvFile), csvLines.join('\n'), 'utf-8');

            const preview = topLeads.slice(0, 8)
                .map((l, i) => `${i + 1}. [${l.score}/100] ${l.name} | Tel: ${l.phone || 'sem tel'} | ${l.address || city} (${l.reason})`)
                .join('\n');

            return {
                success: true,
                output: `Encontrados ${topLeads.length} leads qualificados de "${niche}" em ${city}!\nSalvo em outputs/${mdFile} e outputs/${csvFile}\n\nTop Leads:\n${preview}`,
            };
        } catch (e: any) {
            return { success: false, output: '', error: `Lead search failed: ${e.message}` };
        }
    }

    private formatBrazilWhatsApp(rawPhone: string): string {
        const digits = rawPhone.replace(/\D/g, '');
        if (digits.length < 10) return '';
        const withCountry = digits.startsWith('55') ? digits : `55${digits}`;
        return `https://wa.me/${withCountry}`;
    }

    private mapNicheToOsmFilter(niche: string): string {
        const n = niche.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (/dent|odonto/.test(n)) return '["amenity"="dentist"]';
        if (/clinica|medic|saude/.test(n)) return '["amenity"~"clinic|doctors"]';
        if (/estetic|salao|barbear|belez|cabel/.test(n)) return '["shop"~"beauty|hairdresser"]';
        if (/advog|jurid/.test(n)) return '["office"="lawyer"]';
        if (/vet|pet/.test(n)) return '["amenity"="veterinary"]';
        if (/oficin|mecan|auto|carro/.test(n)) return '["shop"="car_repair"]';
        if (/academ|pilates|fitness/.test(n)) return '["leisure"="fitness_centre"]';
        if (/contab|contad/.test(n)) return '["office"="accountant"]';
        if (/arquit|engenhar/.test(n)) return '["office"~"architect|engineer"]';
        if (/imob/.test(n)) return '["office"="estate_agent"]';
        if (/fisio/.test(n)) return '["healthcare"="physiotherapist"]';
        if (/restaur|pizz|lanch|padar/.test(n)) return '["amenity"~"restaurant|cafe"]';
        return '["amenity"="dentist"]';
    }

    private async fetchLeadsOpenStreetMap(niche: string, city: string, onlyWithoutWebsite: boolean) {
        const osmFilter = this.mapNicheToOsmFilter(niche);
        const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(city + ', Brazil')}&format=json&limit=1`;
        const nomRes = await fetch(nomUrl, {
            headers: { 'User-Agent': 'AgentOffice-LeadFinder/1.0' },
        });
        if (!nomRes.ok) {
            throw new Error(`Nominatim geocode failed (${nomRes.status})`);
        }
        const nomData = await nomRes.json();
        if (!Array.isArray(nomData) || nomData.length === 0 || !nomData[0].boundingbox) {
            throw new Error(`Cidade "${city}" não encontrada no mapa do Brasil.`);
        }

        const [south, north, west, east] = nomData[0].boundingbox;
        const query = `
[out:json][timeout:20];
(
  node${osmFilter}(${south},${west},${north},${east});
  way${osmFilter}(${south},${west},${north},${east});
);
out tags center;
`;
        const endpoints = [
            'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
            'https://overpass-api.de/api/interpreter',
            'https://overpass.kumi.systems/api/interpreter',
        ];

        let data: any = null;
        let lastErr = '';
        for (const url of endpoints) {
            try {
                const res = await fetch(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'User-Agent': 'AgentOffice-LeadFinder/1.0',
                    },
                    body: `data=${encodeURIComponent(query)}`,
                });
                if (res.ok) {
                    const parsed = await res.json();
                    if (parsed && Array.isArray(parsed.elements)) {
                        data = parsed;
                        break;
                    }
                    lastErr = 'Invalid Overpass payload';
                } else {
                    lastErr = `${res.status} ${res.statusText}`;
                }
            } catch (err: any) {
                lastErr = err.message;
            }
        }

        if (!data) {
            throw new Error(`Overpass API unavailable (${lastErr})`);
        }

        const results: Array<{
            name: string;
            phone: string;
            whatsappLink: string;
            address: string;
            website: string;
            social: string;
            score: number;
            reason: string;
        }> = [];

        const seen = new Set<string>();
        for (const el of data.elements || []) {
            const tags = el.tags || {};
            const name = (tags.name || '').trim();
            if (!name || seen.has(name.toLowerCase())) continue;
            seen.add(name.toLowerCase());

            const website = tags.website || tags['contact:website'] || tags.url || '';
            if (onlyWithoutWebsite && website) continue;

            const phone = tags['contact:whatsapp'] || tags.phone || tags['contact:phone'] || '';
            const social = tags['contact:instagram'] || tags['contact:facebook'] || tags.instagram || tags.facebook || '';
            const addrParts = [tags['addr:street'], tags['addr:housenumber'], tags['addr:suburb']].filter(Boolean);
            const address = addrParts.join(', ');

            let score = 0;
            const reasons: string[] = [];
            if (!website) { score += 40; reasons.push('Sem site'); }
            if (phone) { score += 30; reasons.push('Tem tel/WhatsApp'); }
            if (address) { score += 15; reasons.push('Endereço completo'); }
            if (social) { score += 15; reasons.push('Só rede social'); }

            results.push({
                name,
                phone,
                whatsappLink: this.formatBrazilWhatsApp(phone),
                address,
                website,
                social,
                score,
                reason: reasons.join(' + '),
            });
        }
        return results;
    }

    private async fetchLeadsGooglePlaces(niche: string, city: string, apiKey: string, onlyWithoutWebsite: boolean) {
        const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.websiteUri,places.rating,places.userRatingCount',
            },
            body: JSON.stringify({
                textQuery: `${niche} em ${city}, Brasil`,
                languageCode: 'pt-BR',
                maxResultCount: 20,
            }),
        });
        if (!res.ok) {
            throw new Error(`Google Places Error: ${res.status} ${res.statusText}`);
        }
        const data = await res.json();
        const results: Array<{
            name: string;
            phone: string;
            whatsappLink: string;
            address: string;
            website: string;
            social: string;
            rating?: string;
            score: number;
            reason: string;
        }> = [];

        for (const p of data.places || []) {
            const website = p.websiteUri || '';
            if (onlyWithoutWebsite && website) continue;
            const phone = p.nationalPhoneNumber || '';
            const rating = Number(p.rating || 0);
            const reviews = Number(p.userRatingCount || 0);

            let score = 0;
            const reasons: string[] = [];
            if (!website) { score += 40; reasons.push('Sem site'); }
            if (phone) { score += 20; reasons.push('Tem tel'); }
            if (rating >= 4.5) { score += 20; reasons.push(`${rating}★`); }
            if (reviews >= 20) { score += 20; reasons.push(`${reviews} avaliações`); }

            results.push({
                name: p.displayName?.text || 'Sem nome',
                phone,
                whatsappLink: this.formatBrazilWhatsApp(phone),
                address: p.formattedAddress || '',
                website,
                social: '',
                rating: rating ? `${rating}★ (${reviews})` : '',
                score,
                reason: reasons.join(' + '),
            });
        }
        return results;
    }
}

