import express from 'express';
import { Server } from 'colyseus';
import { createServer } from 'http';
import { OfficeRoom } from './rooms/OfficeRoom';

// Setup Express
const app = express();
app.use(express.json());

import fs from 'fs/promises';
import path from 'path';

// Basic REST API for Office Management
app.get('/api/offices', (req, res) => {
    const room = OfficeRoom.getActiveRoom();
    res.json({ status: 'ok', active: Boolean(room), summary: room ? room.getRuntimeSummary() : null });
});

app.get('/api/agents', (req, res) => {
    const room = OfficeRoom.getActiveRoom();
    if (!room) {
        res.status(503).json({ ok: false, error: 'No active office room.' });
        return;
    }
    res.json({ ok: true, ...room.getRuntimeSummary() });
});

app.get('/api/outputs', async (req, res) => {
    try {
        const outputsDir = path.resolve(process.cwd(), 'outputs');
        await fs.mkdir(outputsDir, { recursive: true });
        const files = (await fs.readdir(outputsDir)).sort().reverse();
        res.json({ ok: true, outputsDir, files });
    } catch (err: any) {
        res.status(500).json({ ok: false, error: err.message });
    }
});

app.post('/api/vote-chaos', (req, res) => {
    const room = OfficeRoom.getActiveRoom();
    if (!room) {
        res.status(503).json({ ok: false, error: 'No active office room.' });
        return;
    }
    const { event, voterId } = req.body || {};
    const result = room.registerAudienceVote(event || 'server_outage', voterId);
    res.json({ ok: true, ...result });
});

app.get('/api/episode-recap', (req, res) => {
    const room = OfficeRoom.getActiveRoom();
    if (!room) {
        res.status(503).json({ ok: false, error: 'No active office room.' });
        return;
    }
    res.json({ ok: true, recap: room.getEpisodeRecap() });
});

// Create HTTP and Colyseus server
const httpServer = createServer(app);
const colyseusServer = new Server({
    server: httpServer,
});

// Define Rooms
colyseusServer.define('office', OfficeRoom);

// Start listening
const PORT = Number(process.env.PORT || 3000);
colyseusServer.listen(PORT).then(() => {
    console.log(`[Server] AgentOffice Engine listening on ws://localhost:${PORT}`);
});
