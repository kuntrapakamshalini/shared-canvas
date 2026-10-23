const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const sqlite3 = require("sqlite3").verbose();
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, "../FRONTEND")));

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "../FRONTEND/index.html"));
});

const PORT = process.env.PORT || 8081;

const THEMES = [
    "Renaissance",
    "Impressionism",
    "Surrealism",
    "Expressionism",
    "Japanese Art",
    "Modern Art",
    "Romanticism",
    "Baroque",
    "Pop Art",
    "Portraits"
];

// Keep the database outside the public static-file directory.
const dataDir = path.join(__dirname, ".data");
fs.mkdirSync(dataDir, { recursive: true });

const db = new sqlite3.Database(
    path.join(dataDir, "gallery.sqlite"),
    (err) => {
        if (err) {
            console.error("Database connection failed:", err.message);
            process.exit(1);
        }

        console.log("SQLite database connected.");
    }
);

db.serialize(() => {
    db.run(`
        CREATE TABLE IF NOT EXISTS galleries (
            code TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            theme TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    `);
});

function createRoomCode() {
    return "SC" + Math.floor(1000 + Math.random() * 9000);
}

function generateUniqueCode(callback) {
    const code = createRoomCode();

    db.get(
        "SELECT code FROM galleries WHERE code = ?",
        [code],
        (err, row) => {
            if (err) return callback(err);
            if (row) return generateUniqueCode(callback);
            callback(null, code);
        }
    );
}

// CREATE ROOM
app.post("/api/gallery/rooms", (req, res) => {
    const name = String(req.body.name || "My Shared Gallery")
        .trim()
        .slice(0, 100);

    const theme = String(req.body.theme || "");

    if (!THEMES.includes(theme)) {
        return res.status(400).json({
            error: "Invalid gallery theme",
            allowedThemes: THEMES
        });
    }

    generateUniqueCode((err, code) => {
        if (err) {
            console.error(err);
            return res.status(500).json({
                error: "Could not generate room code"
            });
        }

        const galleryName = name || "My Shared Gallery";

        db.run(
            "INSERT INTO galleries (code, name, theme) VALUES (?, ?, ?)",
            [code, galleryName, theme],
            function (insertErr) {
                if (insertErr) {
                    console.error(insertErr);
                    return res.status(500).json({
                        error: "Could not save gallery"
                    });
                }

                res.status(201).json({
                    code,
                    name: galleryName,
                    theme
                });
            }
        );
    });
});

// GET ROOM
app.get("/api/gallery/rooms/:code", (req, res) => {
    const code = String(req.params.code || "").trim().toUpperCase();

    db.get(
        "SELECT code, name, theme FROM galleries WHERE code = ?",
        [code],
        (err, gallery) => {
            if (err) {
                console.error(err);
                return res.status(500).json({
                    error: "Could not retrieve gallery"
                });
            }

            if (!gallery) {
                return res.status(404).json({
                    error: "Gallery not found"
                });
            }

            res.json(gallery);
        }
    );
});

// MULTIPLAYER
io.on("connection", (socket) => {
    socket.on("join-gallery", (data = {}) => {
        const room = String(data.room || "").trim().toUpperCase();

        db.get(
            "SELECT code FROM galleries WHERE code = ?",
            [room],
            (err, gallery) => {
                if (err || !gallery) {
                    socket.emit("gallery-error", "Gallery not found");
                    return;
                }

                const previousRoom = socket.data.room;

                if (previousRoom && previousRoom !== room) {
                    socket.leave(previousRoom);
                    socket.to(previousRoom).emit("player-left", socket.id);
                }

                socket.join(room);
                socket.data.room = room;
                socket.data.avatar =
                    data.avatar === "male" ? "male" : "female";

                socket.to(room).emit("player-joined", {
                    id: socket.id,
                    avatar: socket.data.avatar,
                    x: 500,
                    y: 300
                });
            }
        );
    });

    socket.on("chat-message", (value) => {
        const room = socket.data.room;
        const text = String(
            typeof value === "string" ? value : value?.text || ""
        ).trim();

        if (!room || !text) return;

        io.to(room).emit("chat-message", {
            sender: socket.data.avatar || "Guest",
            text: text.slice(0, 1000)
        });
    });

    socket.on("player-move", (position = {}) => {
        const room = socket.data.room;

        if (
            !room ||
            !Number.isFinite(position.x) ||
            !Number.isFinite(position.y)
        ) {
            return;
        }

        socket.to(room).emit("player-move", {
            id: socket.id,
            x: position.x,
            y: position.y,
            avatar: socket.data.avatar
        });
    });

    socket.on("disconnect", () => {
        const room = socket.data.room;

        if (room) {
            socket.to(room).emit("player-left", socket.id);
        }
    });
});

server.listen(PORT, () => {
    console.log(`Shared Canvas running at http://localhost:${PORT}`);
});

function shutdown() {
    server.close(() => {
        db.close();
        process.exit(0);
    });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
