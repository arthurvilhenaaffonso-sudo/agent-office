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
            case 'test_site':
                return this.testSite(params);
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
        country?: string;
        limit?: number;
        onlyWithoutWebsite?: boolean;
    }): Promise<ToolResult> {
        const niche = String(params.niche || 'dentist').trim();
        const city = String(params.city || 'Curitiba').trim();
        const country = String(params.country || 'Brazil').trim();
        const limit = Math.min(50, Math.max(5, Number(params.limit || 20)));
        const onlyWithoutWebsite = params.onlyWithoutWebsite !== false;

        try {
            let leads: Array<{
                name: string;
                phone: string;
                whatsappLink: string;
                address: string;
                website: string;
                email?: string;
                social: string;
                rating?: string;
                score: number;
                reason: string;
            }> = [];

            const googleKey = process.env.GOOGLE_PLACES_API_KEY;
            if (googleKey) {
                leads = await this.fetchLeadsGooglePlaces(niche, `${city}, ${country}`, googleKey, onlyWithoutWebsite);
            } else {
                leads = await this.fetchLeadsOpenStreetMap(niche, city, country, onlyWithoutWebsite);
            }

            // Sort by highest buyer probability score first
            leads.sort((a, b) => b.score - a.score);
            const topLeads = leads.slice(0, limit);

            if (topLeads.length === 0) {
                return {
                    success: true,
                    output: `Nenhum lead encontrado para "${niche}" em "${city}, ${country}" com os filtros atuais. Tente outra cidade (ex.: Orlando/Miami/Austin nos EUA, Lisboa/Porto em Portugal, ou Curitiba/Campinas no Brasil).`,
                };
            }

            // Save Markdown + CSV reports to outputs/
            await fs.mkdir(this.outputsDir, { recursive: true });
            const baseSlug = `leads_${this.sanitizeSlug(niche)}_${this.sanitizeSlug(city)}_${this.sanitizeSlug(country)}`;
            const mdFile = `${baseSlug}.md`;
            const csvFile = `${baseSlug}.csv`;

            const mdLines = [
                `# Leads Qualificados — ${niche} em ${city}, ${country} (Sem Site)`,
                ``,
                `> Fonte: ${googleKey ? 'Google Places API' : 'OpenStreetMap (Grátis — Global)'} | Total filtrado: **${topLeads.length}** de ${leads.length} negócios`,
                ``,
                `| Score | Negócio | Telefone / WhatsApp | E-mail / Social / Busca Rápida | Endereço | Sinal / Motivo |`,
                `| :---: | :--- | :--- | :--- | :--- | :--- |`,
                ...topLeads.map(l => {
                    const contact = l.whatsappLink ? `[${l.phone}](${l.whatsappLink})` : (l.phone || '—');
                    const extras: string[] = [];
                    if (l.email) extras.push(`[${l.email}](mailto:${l.email})`);
                    if (l.social) extras.push(`[Social](${l.social.startsWith('http') ? l.social : 'https://instagram.com/' + l.social.replace(/^@/, '')})`);
                    const q = encodeURIComponent(`${l.name} ${city} ${country} instagram OR facebook OR email`);
                    extras.push(`[🔍 Achar IG/Email](https://www.google.com/search?q=${q})`);
                    return `| **${l.score}/100** | ${l.name} | ${contact} | ${extras.join(' · ')} | ${l.address || city} | ${l.reason} |`;
                }),
                ``,
            ];
            await fs.writeFile(path.join(this.outputsDir, mdFile), mdLines.join('\n'), 'utf-8');

            const csvEscape = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
            const csvLines = [
                'score,nome,telefone,whatsapp_link,email,social,busca_rapida_ig_email,endereco,motivo',
                ...topLeads.map(l => {
                    const q = encodeURIComponent(`${l.name} ${city} ${country} instagram OR facebook OR email`);
                    return [
                        l.score,
                        csvEscape(l.name),
                        csvEscape(l.phone),
                        csvEscape(l.whatsappLink),
                        csvEscape(l.email || ''),
                        csvEscape(l.social),
                        csvEscape(`https://www.google.com/search?q=${q}`),
                        csvEscape(l.address),
                        csvEscape(l.reason),
                    ].join(',');
                }),
            ];
            await fs.writeFile(path.join(this.outputsDir, csvFile), csvLines.join('\n'), 'utf-8');

            const preview = topLeads.slice(0, 8)
                .map((l, i) => `${i + 1}. [${l.score}/100] ${l.name} | Tel: ${l.phone || 'sem tel'}${l.email ? ' | Email: ' + l.email : ''}${l.social ? ' | Social: ' + l.social : ''} | ${l.address || city} (${l.reason})`)
                .join('\n');

            return {
                success: true,
                output: `Encontrados ${topLeads.length} leads qualificados de "${niche}" em ${city}, ${country}!\nSalvo em outputs/${mdFile} e outputs/${csvFile}\n\nTop Leads:\n${preview}`,
            };
        } catch (e: any) {
            return { success: false, output: '', error: `Lead search failed: ${e.message}` };
        }
    }

    private formatWhatsAppLink(rawPhone: string, country: string): string {
        const digits = rawPhone.replace(/\D/g, '');
        if (digits.length < 9) return '';
        const c = country.toLowerCase();
        if (/brazil|brasil|br/.test(c)) {
            const withCountry = digits.startsWith('55') ? digits : `55${digits}`;
            return `https://wa.me/${withCountry}`;
        }
        if (/usa|united states|us|canada/.test(c)) {
            const withCountry = digits.startsWith('1') ? digits : `1${digits}`;
            return `https://wa.me/${withCountry}`;
        }
        if (/portugal|pt/.test(c)) {
            const withCountry = digits.startsWith('351') ? digits : `351${digits}`;
            return `https://wa.me/${withCountry}`;
        }
        return `https://wa.me/${digits}`;
    }

    private mapNicheToOsmFilter(niche: string): string {
        const n = niche.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (/dent|odonto/.test(n)) return '["amenity"="dentist"]';
        if (/clinica|clinic|medic|doctor|saude|chiro/.test(n)) return '["amenity"~"clinic|doctors"]';
        if (/estetic|salao|salon|barbear|barber|belez|beauty|spa|cabel/.test(n)) return '["shop"~"beauty|hairdresser"]';
        if (/advog|lawyer|attorney|jurid/.test(n)) return '["office"="lawyer"]';
        if (/vet|pet/.test(n)) return '["amenity"="veterinary"]';
        if (/oficin|mecan|auto|carro|car_repair|mechanic/.test(n)) return '["shop"="car_repair"]';
        if (/plumb|encanad/.test(n)) return '["craft"="plumber"]';
        if (/roof|telhad/.test(n)) return '["craft"="roofer"]';
        if (/hvac|ar condic|air/.test(n)) return '["craft"="hvac"]';
        if (/electr|eletric/.test(n)) return '["craft"="electrician"]';
        if (/landscap|jardin|paint|pintor|contract|reforma|build/.test(n)) return '["craft"~"gardener|painter|builder|carpenter"]';
        if (/clean|limpez/.test(n)) return '["craft"="cleaning"]';
        if (/academ|pilates|fitness|gym/.test(n)) return '["leisure"="fitness_centre"]';
        if (/contab|contad|account/.test(n)) return '["office"="accountant"]';
        if (/arquit|archit|engenhar|engineer/.test(n)) return '["office"~"architect|engineer"]';
        if (/imob|real estate|estate/.test(n)) return '["office"="estate_agent"]';
        if (/fisio|physio/.test(n)) return '["healthcare"="physiotherapist"]';
        if (/restaur|pizz|lanch|padar|cafe/.test(n)) return '["amenity"~"restaurant|cafe"]';
        return '["amenity"="dentist"]';
    }

    private async fetchLeadsOpenStreetMap(niche: string, city: string, country: string, onlyWithoutWebsite: boolean) {
        const osmFilter = this.mapNicheToOsmFilter(niche);
        const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(`${city}, ${country}`)}&format=json&limit=1`;
        const nomRes = await fetch(nomUrl, {
            headers: { 'User-Agent': 'AgentOffice-LeadFinder/1.0' },
        });
        if (!nomRes.ok) {
            throw new Error(`Nominatim geocode failed (${nomRes.status})`);
        }
        const nomData = await nomRes.json();
        if (!Array.isArray(nomData) || nomData.length === 0 || !nomData[0].boundingbox) {
            throw new Error(`Cidade "${city}, ${country}" não encontrada no mapa.`);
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
            email?: string;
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
            const email = tags.email || tags['contact:email'] || '';
            const social = tags['contact:instagram'] || tags['contact:facebook'] || tags.instagram || tags.facebook || '';
            const addrParts = [tags['addr:street'], tags['addr:housenumber'], tags['addr:suburb']].filter(Boolean);
            const address = addrParts.join(', ');

            let score = 0;
            const reasons: string[] = [];
            if (!website) { score += 40; reasons.push('Sem site'); }
            if (phone) { score += 30; reasons.push('Tem tel/WhatsApp'); }
            if (email) { score += 10; reasons.push('Tem e-mail'); }
            if (address) { score += 10; reasons.push('Endereço completo'); }
            if (social) { score += 10; reasons.push('Só rede social'); }

            results.push({
                name,
                phone,
                whatsappLink: this.formatWhatsAppLink(phone, country),
                address,
                website,
                email,
                social,
                score: Math.min(100, score),
                reason: reasons.join(' + '),
            });
        }
        return results;
    }

    private async fetchLeadsGooglePlaces(niche: string, location: string, apiKey: string, onlyWithoutWebsite: boolean) {
        const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.websiteUri,places.rating,places.userRatingCount',
            },
            body: JSON.stringify({
                textQuery: `${niche} in ${location}`,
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
                whatsappLink: this.formatWhatsAppLink(phone, location),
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

    /**
     * Automated QA & Feature Tester for both local generated sites (by slug)
     * and live deployed URLs (e.g. Cloudflare Workers / Pages).
     */
    private async testSite(params: { target?: string; url?: string; slug?: string }): Promise<ToolResult> {
        const target = String(params.target || params.url || params.slug || '').trim();
        if (!target) {
            return { success: false, output: '', error: 'Informe target (URL https://... ou slug local como clinica-sorriso-prime).' };
        }

        let html = '';
        let sourceLabel = target;
        let httpInfo = '';
        const criticalErrors: string[] = [];
        const warnings: string[] = [];
        const passed: string[] = [];

        try {
            if (/^https?:\/\//i.test(target)) {
                const start = Date.now();
                const res = await fetch(target, { redirect: 'follow' });
                const ms = Date.now() - start;
                httpInfo = `HTTP ${res.status} (${ms}ms)`;
                if (!res.ok) {
                    criticalErrors.push(`Site retornou erro HTTP ${res.status} (${res.statusText}).`);
                } else {
                    passed.push(`Online com sucesso: HTTP ${res.status} em ${ms}ms.`);
                }
                if (!target.toLowerCase().startsWith('https://')) {
                    warnings.push('URL sem HTTPS — sempre entregue com SSL/HTTPS ativo.');
                } else {
                    passed.push('HTTPS ativo.');
                }
                html = await res.text();
            } else {
                const safeSlug = this.sanitizeSlug(target);
                const candidates = [
                    path.join(this.outputsDir, 'sites', safeSlug, 'index.html'),
                    path.resolve(process.cwd(), 'demos', safeSlug, 'index.html'),
                    path.resolve(process.cwd(), '../../demos', safeSlug, 'index.html'),
                ];
                let foundPath = '';
                for (const c of candidates) {
                    try {
                        await fs.access(c);
                        foundPath = c;
                        break;
                    } catch {
                        // continue
                    }
                }
                if (!foundPath) {
                    return { success: false, output: '', error: `Site local "${target}" não encontrado em outputs/sites/ nem em demos/.` };
                }
                sourceLabel = foundPath;
                html = await fs.readFile(foundPath, 'utf-8');
                passed.push(`Arquivo local carregado (${html.length} bytes).`);
            }

            // 1. HTML structure & SEO
            if (/<!doctype html>/i.test(html)) passed.push('DOCTYPE HTML5 válido.');
            else criticalErrors.push('Faltando <!DOCTYPE html>.');

            const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
            if (titleMatch && titleMatch[1].trim().length >= 5) {
                passed.push(`Título SEO presente: "${titleMatch[1].trim().slice(0, 60)}"`);
            } else {
                criticalErrors.push('Tag <title> ausente ou muito curta.');
            }

            if (/<meta[^>]+name=["']description["'][^>]*>/i.test(html)) {
                passed.push('Meta description configurada.');
            } else {
                warnings.push('Meta description ausente (importante para preview no Google e WhatsApp).');
            }

            if (/<h1[^>]*>/i.test(html)) passed.push('Heading principal <h1> encontrado.');
            else warnings.push('Nenhuma tag <h1> encontrada.');

            // 2. Mobile responsiveness
            if (/<meta[^>]+name=["']viewport["'][^>]*>/i.test(html)) {
                passed.push('Meta viewport mobile configurada.');
            } else {
                criticalErrors.push('Faltando <meta name="viewport"> — o site vai quebrar no celular.');
            }

            if (/@media\s*\(|sm:|md:|lg:|grid-template-columns|flex-wrap/i.test(html)) {
                passed.push('CSS responsivo detectado (@media / grid / flex).');
            } else {
                warnings.push('Poucos sinais de CSS responsivo — revise no celular.');
            }

            // 3. Links & WhatsApp validation
            const hrefMatches = [...html.matchAll(/<a\b[^>]*href=["']([^"']*)["'][^>]*>/gi)].map(m => m[1].trim());
            const waLinks = hrefMatches.filter(h => /wa\.me|whatsapp\.com/i.test(h));
            const emptyLinks = hrefMatches.filter(h => h === '' || h === '#' || /^javascript:/i.test(h));

            if (waLinks.length > 0) {
                passed.push(`${waLinks.length} botão(ões)/link(s) de WhatsApp encontrados.`);
                const fakeWa = waLinks.filter(w => /(5511999999999|550000000000|000000000|12345678|SEU_NUMERO|XXXXXXXX)/i.test(w));
                if (fakeWa.length > 0) {
                    warnings.push(`Link de WhatsApp ainda usa número de demonstração/placeholder (${fakeWa[0].slice(0, 50)}) — troque pelo número real do cliente antes de entregar!`);
                }
            } else {
                warnings.push('Nenhum link de WhatsApp (wa.me) encontrado — essencial para conversão local.');
            }

            if (emptyLinks.length > 0) {
                warnings.push(`${emptyLinks.length} link(s) vazios ou apontando para "#" (revise se todos levam a alguma seção/ação real).`);
            }

            // 4. Forms check
            const formMatches = [...html.matchAll(/<form\b([^>]*)>/gi)];
            if (formMatches.length > 0) {
                const hasJsHandler = /addEventListener\s*\(\s*["']submit["']|onsubmit=/i.test(html);
                const hasAction = formMatches.every(m => /action=["']https?:\/\//i.test(m[1]));
                if (hasJsHandler || hasAction) {
                    passed.push(`${formMatches.length} formulário(s) com handler/action configurados.`);
                } else {
                    criticalErrors.push('Formulário encontrado sem action válida nem handler JS de submit (botão enviar não fará nada).');
                }
            }

            // 5. Inline JavaScript syntax validation
            const scriptBlocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
            let jsErrors = 0;
            for (let i = 0; i < scriptBlocks.length; i++) {
                const code = scriptBlocks[i][1].trim();
                if (!code) continue;
                try {
                    // Validate JS syntax without executing it
                    new Function(code);
                } catch (jsErr: any) {
                    jsErrors++;
                    criticalErrors.push(`Erro de sintaxe JavaScript no bloco <script> #${i + 1}: ${jsErr.message}`);
                }
            }
            if (scriptBlocks.length > 0 && jsErrors === 0) {
                passed.push(`${scriptBlocks.length} bloco(s) de JavaScript validados sem erro de sintaxe.`);
            }

            // 6. Placeholder / generic text check
            const placeholderMatches = html.match(/(lorem ipsum|\[todo\]|\[nome|example\.com|seu_telefone|inserir aqui)/gi);
            if (placeholderMatches && placeholderMatches.length > 0) {
                const unique = [...new Set(placeholderMatches.map(s => s.toLowerCase()))];
                criticalErrors.push(`Textos genéricos/placeholders encontrados: ${unique.join(', ')}.`);
            } else {
                passed.push('Nenhum texto genérico (Lorem ipsum / TODO) encontrado.');
            }

            // Compute QA score (0-100)
            const score = Math.max(0, Math.min(100, 100 - criticalErrors.length * 25 - warnings.length * 8));
            const status = criticalErrors.length === 0 && score >= 75 ? 'PASS' : 'FAIL';

            const reportLines = [
                `# Relatório de QA (Tester) — ${target}`,
                ``,
                `- **Status:** **${status}**`,
                `- **Score de Qualidade:** **${score}/100**`,
                `- **Alvo:** \`${sourceLabel}\` ${httpInfo ? `(${httpInfo})` : ''}`,
                ``,
                `## ❌ Erros Críticos (${criticalErrors.length})`,
                criticalErrors.length ? criticalErrors.map(e => `- ${e}`).join('\n') : '- Nenhum erro crítico.',
                ``,
                `## ⚠️ Alertas / Ajustes antes de entregar (${warnings.length})`,
                warnings.length ? warnings.map(w => `- ${w}`).join('\n') : '- Nenhum alerta.',
                ``,
                `## ✅ Testes Aprovados (${passed.length})`,
                passed.map(p => `- ${p}`).join('\n'),
                ``,
            ];
            const reportText = reportLines.join('\n');

            await fs.mkdir(this.outputsDir, { recursive: true });
            const qaFile = `qa_${this.sanitizeSlug(target)}.md`;
            await fs.writeFile(path.join(this.outputsDir, qaFile), reportText, 'utf-8');

            return {
                success: true,
                output: `STATUS: ${status} | Score: ${score}/100 | Salvo em outputs/${qaFile}\n\n${reportText}`,
            };
        } catch (e: any) {
            return { success: false, output: '', error: `test_site falhou: ${e.message}` };
        }
    }
}


