// ============================================================
// RMDS – Relief Management & Distribution System
// server.js  –  Express.js + MySQL2 backend
// ============================================================
// Install dependencies:
//   npm install express mysql2 bcryptjs jsonwebtoken cors dotenv
// Create a .env file (see bottom of this file for template)
// Run:  node server.js
// ============================================================

require("dotenv").config();
const express = require("express");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET =
  process.env.JWT_SECRET || "rmds_super_secret_key_change_in_prod";

// ─── Middleware ───────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve frontend static files
app.use(express.static(path.join(__dirname, "public")));

// ─── MySQL Connection Pool ────────────────────────────────────
const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASS || "",
  database: process.env.DB_NAME || "rmds_db",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// Test DB connection on start
pool
  .getConnection()
  .then((conn) => {
    console.log("✅  MySQL connected");
    conn.release();
  })
  .catch((err) => {
    console.error("❌  MySQL connection failed:", err.message);
  });

// ─── Auth Middleware ──────────────────────────────────────────
function authRequired(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer "))
    return res.status(401).json({ error: "Unauthorised – no token" });
  try {
    req.user = jwt.verify(header.split(" ")[1], JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Unauthorised – invalid token" });
  }
}

function adminOnly(req, res, next) {
  if (req.user?.role !== "admin")
    return res.status(403).json({ error: "Forbidden – admin only" });
  next();
}

// ─── Helper ───────────────────────────────────────────────────
function generateRef(prefix, digits = 4) {
  return (
    prefix +
    "-" +
    String(Math.floor(Math.random() * 10 ** digits)).padStart(digits, "0")
  );
}

async function logActivity(userId, action, entityType = null, entityId = null) {
  try {
    await pool.execute(
      "INSERT INTO activity_log (user_id, action, entity_type, entity_id) VALUES (?,?,?,?)",
      [userId, action, entityType, entityId],
    );
  } catch {
    /* non-fatal */
  }
}

// ============================================================
//  AUTH ROUTES
// ============================================================

// POST /api/auth/register
app.post("/api/auth/register", async (req, res) => {
  const {
    first_name,
    last_name,
    email,
    phone,
    password,
    role,
    district,
    organization,
    preferred_type, // donor extras
    skills,
    availability, // volunteer extras
    disaster_type,
    family_size,
    address, // beneficiary extras
  } = req.body;

  if (!first_name || !last_name || !email || !password || !role)
    return res.status(400).json({ error: "Required fields missing" });

  const allowed = ["donor", "volunteer", "beneficiary"];
  if (!allowed.includes(role))
    return res.status(400).json({ error: "Invalid role" });

  try {
    const [existing] = await pool.execute(
      "SELECT id FROM users WHERE email = ?",
      [email],
    );
    if (existing.length)
      return res.status(409).json({ error: "Email already registered" });

    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
      "INSERT INTO users (first_name, last_name, email, phone, password_hash, role, district) VALUES (?,?,?,?,?,?,?)",
      [
        first_name,
        last_name,
        email,
        phone || null,
        hash,
        role,
        district || null,
      ],
    );
    const userId = result.insertId;

    // Insert role-specific profile
    if (role === "donor") {
      await pool.execute(
        "INSERT INTO donors (user_id, organization, preferred_type) VALUES (?,?,?)",
        [userId, organization || null, preferred_type || "Cash"],
      );
    } else if (role === "volunteer") {
      await pool.execute(
        "INSERT INTO volunteers (user_id, skills, availability) VALUES (?,?,?)",
        [userId, skills || null, availability || "Part-time"],
      );
    } else if (role === "beneficiary") {
      await pool.execute(
        "INSERT INTO beneficiaries (user_id, disaster_type, family_size, address) VALUES (?,?,?,?)",
        [
          userId,
          disaster_type || "Flood",
          parseInt(family_size) || 1,
          address || null,
        ],
      );
    }

    await logActivity(userId, `New ${role} registered: ${email}`);
    res.status(201).json({ message: "Registration successful" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/auth/login
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.status(400).json({ error: "Email and password required" });

  try {
    const [rows] = await pool.execute(
      "SELECT id, first_name, last_name, email, role, district, password_hash, is_active FROM users WHERE email = ?",
      [email],
    );
    if (!rows.length)
      return res.status(401).json({ error: "Invalid credentials" });

    const user = rows[0];
    if (!user.is_active)
      return res.status(403).json({ error: "Account deactivated" });

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) return res.status(401).json({ error: "Invalid credentials" });

    const token = jwt.sign(
      {
        id: user.id,
        role: user.role,
        name: `${user.first_name} ${user.last_name}`,
      },
      JWT_SECRET,
      { expiresIn: "8h" },
    );

    await logActivity(user.id, "User logged in");

    res.json({
      token,
      user: {
        id: user.id,
        name: `${user.first_name} ${user.last_name}`,
        email: user.email,
        role: user.role,
        district: user.district,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/auth/me
app.get("/api/auth/me", authRequired, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT id, first_name, last_name, email, role, district, created_at FROM users WHERE id = ?",
      [req.user.id],
    );
    if (!rows.length) return res.status(404).json({ error: "User not found" });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// ============================================================
//  DASHBOARD  STATS
// ============================================================

// GET /api/dashboard/stats   (admin)
app.get("/api/dashboard/stats", authRequired, adminOnly, async (req, res) => {
  try {
    const [[donations]] = await pool.execute(
      "SELECT COALESCE(SUM(amount_cash),0) AS total FROM donations WHERE status='Verified'",
    );
    const [[volunteers]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM volunteers WHERE status='Active'",
    );
    const [[stock]] = await pool.execute(
      "SELECT COALESCE(SUM(quantity),0) AS total FROM inventory",
    );
    const [[people]] = await pool.execute(
      "SELECT COALESCE(SUM(families_served),0) AS total FROM distributions WHERE status='Completed'",
    );
    const [[criticalItems]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM inventory WHERE status='critical'",
    );
    const [[lowItems]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM inventory WHERE status='low'",
    );
    const [[pendingReqs]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM relief_requests WHERE status='Pending'",
    );

    res.json({
      total_donations_cash: donations.total,
      active_volunteers: volunteers.total,
      available_stock: stock.total,
      people_helped: people.total * 5, // avg family size estimate
      critical_stock_items: criticalItems.total,
      low_stock_items: lowItems.total,
      pending_requests: pendingReqs.total,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/dashboard/donor-stats
app.get("/api/dashboard/donor-stats", authRequired, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT COALESCE(SUM(amount_cash),0) AS total_cash, COUNT(*) AS total_count FROM donations WHERE user_id=?",
      [req.user.id],
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/dashboard/volunteer-stats
app.get("/api/dashboard/volunteer-stats", authRequired, async (req, res) => {
  try {
    const [rows] = await pool.execute(
      "SELECT hours_served, status FROM volunteers WHERE user_id=?",
      [req.user.id],
    );
    const [assignments] = await pool.execute(
      "SELECT COUNT(*) AS total FROM distributions WHERE volunteer_id=?",
      [req.user.id],
    );
    res.json({ ...(rows[0] || {}), total_assignments: assignments[0].total });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// GET /api/dashboard/activity
app.get(
  "/api/dashboard/activity",
  authRequired,
  adminOnly,
  async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT a.action, a.created_at, u.first_name, u.last_name
       FROM activity_log a
       LEFT JOIN users u ON u.id = a.user_id
       ORDER BY a.created_at DESC LIMIT 20`,
      );
      res.json(rows);
    } catch (err) {
      res.status(500).json({ error: "Server error" });
    }
  },
);

// ============================================================
//  INVENTORY
// ============================================================

// GET /api/inventory
app.get("/api/inventory", authRequired, async (req, res) => {
  try {
    const { category, location, search } = req.query;
    let sql = "SELECT * FROM inventory WHERE 1=1";
    const params = [];

    if (category) {
      sql += " AND category = ?";
      params.push(category);
    }
    if (location) {
      sql += " AND location LIKE ?";
      params.push(`%${location}%`);
    }
    if (search) {
      sql += " AND name LIKE ?";
      params.push(`%${search}%`);
    }

    sql += " ORDER BY name ASC";
    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/inventory
app.post("/api/inventory", authRequired, adminOnly, async (req, res) => {
  const { name, category, quantity, max_qty, unit, location } = req.body;
  if (!name || !category || quantity === undefined)
    return res.status(400).json({ error: "name, category, quantity required" });

  try {
    const qty = parseInt(quantity);
    const mQty = parseInt(max_qty) || qty * 2;
    const status = qty === 0 ? "critical" : qty / mQty < 0.3 ? "low" : "good";

    const [result] = await pool.execute(
      "INSERT INTO inventory (name, category, quantity, max_qty, unit, location, status) VALUES (?,?,?,?,?,?,?)",
      [name, category, qty, mQty, unit || "units", location || null, status],
    );
    await logActivity(
      req.user.id,
      `Added inventory: ${name}`,
      "inventory",
      result.insertId,
    );
    const [rows] = await pool.execute("SELECT * FROM inventory WHERE id=?", [
      result.insertId,
    ]);
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/inventory/:id
app.put("/api/inventory/:id", authRequired, adminOnly, async (req, res) => {
  const { name, category, quantity, max_qty, unit, location } = req.body;
  try {
    const qty = parseInt(quantity);
    const mQty = parseInt(max_qty);
    const status = qty === 0 ? "critical" : qty / mQty < 0.3 ? "low" : "good";

    await pool.execute(
      "UPDATE inventory SET name=?, category=?, quantity=?, max_qty=?, unit=?, location=?, status=? WHERE id=?",
      [name, category, qty, mQty, unit, location, status, req.params.id],
    );
    await logActivity(
      req.user.id,
      `Updated inventory item #${req.params.id}`,
      "inventory",
      req.params.id,
    );
    const [rows] = await pool.execute("SELECT * FROM inventory WHERE id=?", [
      req.params.id,
    ]);
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// DELETE /api/inventory/:id
app.delete("/api/inventory/:id", authRequired, adminOnly, async (req, res) => {
  try {
    await pool.execute("DELETE FROM inventory WHERE id=?", [req.params.id]);
    await logActivity(
      req.user.id,
      `Deleted inventory item #${req.params.id}`,
      "inventory",
      req.params.id,
    );
    res.json({ message: "Deleted" });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// ============================================================
//  DONATIONS
// ============================================================

// GET /api/donations
app.get("/api/donations", authRequired, async (req, res) => {
  try {
    let sql,
      params = [];

    if (req.user.role === "admin") {
      sql = `SELECT d.*, u.first_name, u.last_name
             FROM donations d LEFT JOIN users u ON u.id = d.user_id
             ORDER BY d.donated_at DESC`;
    } else {
      sql = "SELECT * FROM donations WHERE user_id=? ORDER BY donated_at DESC";
      params.push(req.user.id);
    }

    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/donations
app.post("/api/donations", authRequired, async (req, res) => {
  const { type, amount_cash, item_desc, quantity_item, notes, donor_name } =
    req.body;
  if (!type) return res.status(400).json({ error: "type required" });

  try {
    const ref = generateRef("D", 4);
    const name = donor_name || req.user.name;

    const [result] = await pool.execute(
      `INSERT INTO donations
        (donation_ref, user_id, donor_name, type, amount_cash, item_desc, quantity_item, notes, status)
       VALUES (?,?,?,?,?,?,?,?,'Pending')`,
      [
        ref,
        req.user.id,
        name,
        type,
        amount_cash ? parseFloat(amount_cash) : null,
        item_desc || null,
        quantity_item ? parseInt(quantity_item) : null,
        notes || null,
      ],
    );
    await logActivity(
      req.user.id,
      `New donation ${ref} submitted`,
      "donation",
      result.insertId,
    );
    const [rows] = await pool.execute("SELECT * FROM donations WHERE id=?", [
      result.insertId,
    ]);
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/donations/:id/status   (admin only)
app.put(
  "/api/donations/:id/status",
  authRequired,
  adminOnly,
  async (req, res) => {
    const { status } = req.body;
    const allowed = ["Pending", "Received", "Verified", "Rejected"];
    if (!allowed.includes(status))
      return res.status(400).json({ error: "Invalid status" });

    try {
      await pool.execute("UPDATE donations SET status=? WHERE id=?", [
        status,
        req.params.id,
      ]);
      await logActivity(
        req.user.id,
        `Donation #${req.params.id} status → ${status}`,
        "donation",
        req.params.id,
      );
      res.json({ message: "Status updated" });
    } catch (err) {
      res.status(500).json({ error: "Server error" });
    }
  },
);

// ============================================================
//  VOLUNTEERS
// ============================================================

// GET /api/volunteers
app.get("/api/volunteers", authRequired, async (req, res) => {
  try {
    const { status, district } = req.query;
    let sql = `SELECT u.id, u.first_name, u.last_name, u.email, u.phone, u.district,
                      v.skills, v.availability, v.status, v.hours_served
               FROM volunteers v
               JOIN users u ON u.id = v.user_id
               WHERE 1=1`;
    const params = [];

    if (status) {
      sql += " AND v.status=?";
      params.push(status);
    }
    if (district) {
      sql += " AND u.district=?";
      params.push(district);
    }
    sql += " ORDER BY v.hours_served DESC";

    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/volunteers   (admin adds a volunteer manually)
app.post("/api/volunteers", authRequired, adminOnly, async (req, res) => {
  const {
    first_name,
    last_name,
    email,
    phone,
    district,
    skills,
    availability,
  } = req.body;
  if (!first_name || !email)
    return res.status(400).json({ error: "first_name and email required" });

  try {
    const tempPassword = await bcrypt.hash("Volunteer@1234", 10);
    const [u] = await pool.execute(
      "INSERT INTO users (first_name, last_name, email, phone, password_hash, role, district) VALUES (?,?,?,?,?,'volunteer',?)",
      [
        first_name,
        last_name,
        email,
        phone || null,
        tempPassword,
        district || null,
      ],
    );
    await pool.execute(
      "INSERT INTO volunteers (user_id, skills, availability) VALUES (?,?,?)",
      [u.insertId, skills || null, availability || "Part-time"],
    );
    await logActivity(
      req.user.id,
      `Admin added volunteer: ${email}`,
      "volunteer",
      u.insertId,
    );
    res.status(201).json({ message: "Volunteer added", user_id: u.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/volunteers/:userId/status
app.put(
  "/api/volunteers/:userId/status",
  authRequired,
  adminOnly,
  async (req, res) => {
    const { status } = req.body;
    const allowed = ["Active", "Inactive", "On Mission"];
    if (!allowed.includes(status))
      return res.status(400).json({ error: "Invalid status" });

    try {
      await pool.execute("UPDATE volunteers SET status=? WHERE user_id=?", [
        status,
        req.params.userId,
      ]);
      res.json({ message: "Status updated" });
    } catch (err) {
      res.status(500).json({ error: "Server error" });
    }
  },
);

// ============================================================
//  BENEFICIARIES
// ============================================================

// GET /api/beneficiaries
app.get("/api/beneficiaries", authRequired, async (req, res) => {
  try {
    const { status, district } = req.query;
    let sql = `SELECT u.id, u.first_name, u.last_name, u.email, u.phone, u.district,
                      b.disaster_type, b.family_size, b.address, b.status
               FROM beneficiaries b
               JOIN users u ON u.id = b.user_id
               WHERE 1=1`;
    const params = [];
    if (status) {
      sql += " AND b.status=?";
      params.push(status);
    }
    if (district) {
      sql += " AND u.district=?";
      params.push(district);
    }
    sql += " ORDER BY u.created_at DESC";

    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/beneficiaries  (admin manually registers a beneficiary)
app.post("/api/beneficiaries", authRequired, adminOnly, async (req, res) => {
  const {
    first_name,
    last_name,
    email,
    phone,
    district,
    disaster_type,
    family_size,
    address,
  } = req.body;
  if (!first_name || !email)
    return res.status(400).json({ error: "first_name and email required" });

  try {
    const tempPassword = await bcrypt.hash("Beneficiary@1234", 10);
    const [u] = await pool.execute(
      "INSERT INTO users (first_name, last_name, email, phone, password_hash, role, district) VALUES (?,?,?,?,?,'beneficiary',?)",
      [
        first_name,
        last_name,
        email,
        phone || null,
        tempPassword,
        district || null,
      ],
    );
    await pool.execute(
      "INSERT INTO beneficiaries (user_id, disaster_type, family_size, address) VALUES (?,?,?,?)",
      [
        u.insertId,
        disaster_type || "Flood",
        parseInt(family_size) || 1,
        address || null,
      ],
    );
    await logActivity(
      req.user.id,
      `Admin registered beneficiary: ${email}`,
      "beneficiary",
      u.insertId,
    );
    res
      .status(201)
      .json({ message: "Beneficiary registered", user_id: u.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/beneficiaries/:userId/status
app.put(
  "/api/beneficiaries/:userId/status",
  authRequired,
  adminOnly,
  async (req, res) => {
    const { status } = req.body;
    const allowed = ["Pending", "Verified", "Rejected"];
    if (!allowed.includes(status))
      return res.status(400).json({ error: "Invalid status" });

    try {
      await pool.execute("UPDATE beneficiaries SET status=? WHERE user_id=?", [
        status,
        req.params.userId,
      ]);
      res.json({ message: "Status updated" });
    } catch (err) {
      res.status(500).json({ error: "Server error" });
    }
  },
);

// ============================================================
//  RELIEF REQUESTS
// ============================================================

// GET /api/relief-requests
app.get("/api/relief-requests", authRequired, async (req, res) => {
  try {
    let sql,
      params = [];

    if (req.user.role === "admin") {
      sql = `SELECT r.*, u.first_name, u.last_name
             FROM relief_requests r
             LEFT JOIN users u ON u.id = r.submitted_by
             ORDER BY r.created_at DESC`;
    } else {
      sql =
        "SELECT * FROM relief_requests WHERE submitted_by=? ORDER BY created_at DESC";
      params.push(req.user.id);
    }

    const { status } = req.query;
    if (status && req.user.role === "admin") {
      sql = sql.replace(
        "ORDER BY",
        `AND r.status='${mysql.escape(status).replace(/'/g, "")}' ORDER BY`,
      );
    }

    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/relief-requests
app.post("/api/relief-requests", authRequired, async (req, res) => {
  const {
    area_name,
    district,
    relief_type,
    families_affected,
    description,
    urgency,
  } = req.body;
  if (!area_name || !relief_type)
    return res
      .status(400)
      .json({ error: "area_name and relief_type required" });

  try {
    const ref = generateRef("R", 4);
    const [result] = await pool.execute(
      `INSERT INTO relief_requests
        (request_ref, submitted_by, area_name, district, relief_type, families_affected, description, urgency)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        ref,
        req.user.id,
        area_name,
        district || null,
        relief_type,
        parseInt(families_affected) || 1,
        description || null,
        urgency || "Medium",
      ],
    );
    await logActivity(
      req.user.id,
      `New relief request ${ref} submitted`,
      "relief_request",
      result.insertId,
    );
    const [rows] = await pool.execute(
      "SELECT * FROM relief_requests WHERE id=?",
      [result.insertId],
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/relief-requests/:id/status  (admin only)
app.put(
  "/api/relief-requests/:id/status",
  authRequired,
  adminOnly,
  async (req, res) => {
    const { status } = req.body;
    const allowed = [
      "Pending",
      "Approved",
      "Processing",
      "Fulfilled",
      "Rejected",
    ];
    if (!allowed.includes(status))
      return res.status(400).json({ error: "Invalid status" });

    try {
      await pool.execute(
        "UPDATE relief_requests SET status=?, reviewed_by=? WHERE id=?",
        [status, req.user.id, req.params.id],
      );
      await logActivity(
        req.user.id,
        `Relief request #${req.params.id} status → ${status}`,
        "relief_request",
        req.params.id,
      );
      res.json({ message: "Status updated" });
    } catch (err) {
      res.status(500).json({ error: "Server error" });
    }
  },
);

// ============================================================
//  DISTRIBUTIONS
// ============================================================

// GET /api/distributions
app.get("/api/distributions", authRequired, async (req, res) => {
  try {
    let sql,
      params = [];

    if (req.user.role === "volunteer") {
      sql =
        "SELECT * FROM distributions WHERE volunteer_id=? ORDER BY scheduled_date DESC";
      params.push(req.user.id);
    } else {
      sql = "SELECT * FROM distributions ORDER BY scheduled_date DESC";
    }

    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// POST /api/distributions  (admin schedules a distribution)
app.post("/api/distributions", authRequired, adminOnly, async (req, res) => {
  const {
    area,
    relief_type,
    families_served,
    volunteer_id,
    volunteer_name,
    scheduled_date,
    notes,
  } = req.body;
  if (!area || !relief_type)
    return res.status(400).json({ error: "area and relief_type required" });

  try {
    const ref = generateRef("DT", 4);
    const [result] = await pool.execute(
      `INSERT INTO distributions
        (dist_ref, area, relief_type, families_served, volunteer_id, volunteer_name, scheduled_date, notes)
       VALUES (?,?,?,?,?,?,?,?)`,
      [
        ref,
        area,
        relief_type,
        parseInt(families_served) || 0,
        volunteer_id || null,
        volunteer_name || null,
        scheduled_date || null,
        notes || null,
      ],
    );
    await logActivity(
      req.user.id,
      `Distribution ${ref} scheduled for ${area}`,
      "distribution",
      result.insertId,
    );
    const [rows] = await pool.execute(
      "SELECT * FROM distributions WHERE id=?",
      [result.insertId],
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/distributions/:id/status
app.put(
  "/api/distributions/:id/status",
  authRequired,
  adminOnly,
  async (req, res) => {
    const { status } = req.body;
    const allowed = ["Scheduled", "In Progress", "Completed", "Cancelled"];
    if (!allowed.includes(status))
      return res.status(400).json({ error: "Invalid status" });

    try {
      await pool.execute("UPDATE distributions SET status=? WHERE id=?", [
        status,
        req.params.id,
      ]);
      await logActivity(
        req.user.id,
        `Distribution #${req.params.id} → ${status}`,
        "distribution",
        req.params.id,
      );
      res.json({ message: "Status updated" });
    } catch (err) {
      res.status(500).json({ error: "Server error" });
    }
  },
);

// ============================================================
//  REPORTS
// ============================================================

// GET /api/reports/summary
app.get("/api/reports/summary", authRequired, adminOnly, async (req, res) => {
  try {
    const [[donations]] = await pool.execute(
      "SELECT COALESCE(SUM(amount_cash),0) AS total_cash, COUNT(*) AS count FROM donations WHERE status='Verified'",
    );
    const [[beneficiaries]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM beneficiaries WHERE status='Verified'",
    );
    const [[families]] = await pool.execute(
      "SELECT COALESCE(SUM(families_served),0) AS total FROM distributions WHERE status='Completed'",
    );
    const [[volunteers]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM volunteers WHERE status IN ('Active','On Mission')",
    );
    const [byDistrict] = await pool.execute(
      `SELECT u.district, SUM(d.families_served) AS families
       FROM distributions d
       JOIN users u ON u.id = d.volunteer_id
       WHERE d.status='Completed'
       GROUP BY u.district ORDER BY families DESC LIMIT 8`,
    );
    const [monthly] = await pool.execute(
      `SELECT MONTH(donated_at) AS month, SUM(amount_cash) AS total_cash, COUNT(*) AS count
       FROM donations WHERE YEAR(donated_at) = YEAR(NOW()) AND amount_cash IS NOT NULL
       GROUP BY MONTH(donated_at) ORDER BY month`,
    );
    const [reliefTypes] = await pool.execute(
      `SELECT relief_type, COUNT(*) AS count FROM distributions GROUP BY relief_type ORDER BY count DESC`,
    );

    res.json({
      total_donations_cash: donations.total_cash,
      total_donations_count: donations.count,
      verified_beneficiaries: beneficiaries.total,
      families_served: families.total,
      active_volunteers: volunteers.total,
      by_district: byDistrict,
      monthly_donations: monthly,
      relief_types: reliefTypes,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server error" });
  }
});

// ============================================================
//  USERS MANAGEMENT  (admin)
// ============================================================

// GET /api/users
app.get("/api/users", authRequired, adminOnly, async (req, res) => {
  try {
    const { role } = req.query;
    let sql =
      "SELECT id, first_name, last_name, email, phone, role, district, is_active, created_at FROM users WHERE 1=1";
    const params = [];
    if (role) {
      sql += " AND role=?";
      params.push(role);
    }
    sql += " ORDER BY created_at DESC";
    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

// PUT /api/users/:id/toggle-active
app.put(
  "/api/users/:id/toggle-active",
  authRequired,
  adminOnly,
  async (req, res) => {
    try {
      await pool.execute(
        "UPDATE users SET is_active = NOT is_active WHERE id=?",
        [req.params.id],
      );
      res.json({ message: "User status toggled" });
    } catch (err) {
      res.status(500).json({ error: "Server error" });
    }
  },
);

// ============================================================
//  CATCH-ALL – Serve frontend SPA
// ============================================================
app.use((req, res) => {
  res.status(404).send("Not Found");
});
// ─── Start Server ─────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀  RMDS backend running → http://localhost:${PORT}`);
  console.log(`📄  API base:  http://localhost:${PORT}/api`);
});

// ============================================================
// .env template – create a file named ".env" in the same folder:
// ============================================================
// PORT=3000
// DB_HOST=localhost
// DB_PORT=3306
// DB_USER=root
// DB_PASS=yourpassword
// DB_NAME=rmds_db
// JWT_SECRET=change_this_to_a_long_random_string
// ============================================================
