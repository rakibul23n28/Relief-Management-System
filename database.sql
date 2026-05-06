-- ============================================================
-- RMDS – Relief Management & Distribution System
-- Database Schema
-- MySQL 8.0+
-- ============================================================

CREATE DATABASE IF NOT EXISTS rmds_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE rmds_db;

-- ============================================================
-- USERS (admins, donors, volunteers, beneficiaries)
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  first_name    VARCHAR(80)  NOT NULL,
  last_name     VARCHAR(80)  NOT NULL,
  email         VARCHAR(180) NOT NULL UNIQUE,
  phone         VARCHAR(20),
  password_hash VARCHAR(255) NOT NULL,
  role          ENUM('admin','donor','volunteer','beneficiary') NOT NULL DEFAULT 'donor',
  district      VARCHAR(60),
  is_active     TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- ============================================================
-- DONORS  (extra profile linked to users)
-- ============================================================
CREATE TABLE IF NOT EXISTS donors (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  user_id             INT          NOT NULL UNIQUE,
  organization        VARCHAR(120),
  preferred_type      ENUM('Cash','Food','Clothing','Medicine','Mixed') DEFAULT 'Cash',
  total_donated_cash  DECIMAL(14,2) NOT NULL DEFAULT 0,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ============================================================
-- VOLUNTEERS  (extra profile linked to users)
-- ============================================================
CREATE TABLE IF NOT EXISTS volunteers (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  user_id      INT          NOT NULL UNIQUE,
  skills       VARCHAR(255),
  availability ENUM('Full-time','Part-time','Weekends only') DEFAULT 'Part-time',
  status       ENUM('Active','Inactive','On Mission')        DEFAULT 'Active',
  hours_served INT          NOT NULL DEFAULT 0,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ============================================================
-- BENEFICIARIES  (extra profile linked to users)
-- ============================================================
CREATE TABLE IF NOT EXISTS beneficiaries (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  user_id        INT NOT NULL UNIQUE,
  disaster_type  ENUM('Flood','Cyclone','Fire','Drought','Landslide') DEFAULT 'Flood',
  family_size    INT NOT NULL DEFAULT 1,
  address        VARCHAR(255),
  status         ENUM('Pending','Verified','Rejected') DEFAULT 'Pending',
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ============================================================
-- INVENTORY
-- ============================================================
CREATE TABLE IF NOT EXISTS inventory (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(120) NOT NULL,
  category   ENUM('Food','Water','Medicine','Clothing','Shelter','Equipment') NOT NULL,
  quantity   INT          NOT NULL DEFAULT 0,
  max_qty    INT          NOT NULL DEFAULT 1000,
  unit       VARCHAR(40)  NOT NULL DEFAULT 'units',
  location   VARCHAR(120),
  status     ENUM('good','low','critical') NOT NULL DEFAULT 'good',
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- ============================================================
-- DONATIONS
-- ============================================================
CREATE TABLE IF NOT EXISTS donations (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  donation_ref  VARCHAR(20)  NOT NULL UNIQUE,
  user_id       INT,                          -- NULL = anonymous
  donor_name    VARCHAR(120) NOT NULL DEFAULT 'Anonymous',
  type          ENUM('Cash','Food','Clothing','Medicine','Mixed') NOT NULL,
  amount_cash   DECIMAL(14,2) DEFAULT NULL,   -- set when type = Cash
  item_desc     VARCHAR(255)  DEFAULT NULL,   -- set for in-kind
  quantity_item INT           DEFAULT NULL,
  status        ENUM('Pending','Received','Verified','Rejected') NOT NULL DEFAULT 'Pending',
  notes         TEXT,
  donated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- ============================================================
-- RELIEF REQUESTS
-- ============================================================
CREATE TABLE IF NOT EXISTS relief_requests (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  request_ref  VARCHAR(20)  NOT NULL UNIQUE,
  submitted_by INT,                           -- user_id (beneficiary / volunteer)
  area_name    VARCHAR(120) NOT NULL,
  district     VARCHAR(60),
  relief_type  VARCHAR(80)  NOT NULL,
  families_affected INT NOT NULL DEFAULT 1,
  description  TEXT,
  urgency      ENUM('Low','Medium','High','Critical') DEFAULT 'Medium',
  status       ENUM('Pending','Approved','Processing','Fulfilled','Rejected') NOT NULL DEFAULT 'Pending',
  reviewed_by  INT DEFAULT NULL,             -- admin user_id
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (submitted_by) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (reviewed_by)  REFERENCES users(id) ON DELETE SET NULL
);

-- ============================================================
-- DISTRIBUTION EVENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS distributions (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  dist_ref        VARCHAR(20)  NOT NULL UNIQUE,
  area            VARCHAR(120) NOT NULL,
  relief_type     VARCHAR(80)  NOT NULL,
  families_served INT          NOT NULL DEFAULT 0,
  volunteer_id    INT          DEFAULT NULL,  -- lead volunteer user_id
  volunteer_name  VARCHAR(120),
  scheduled_date  DATE,
  status          ENUM('Scheduled','In Progress','Completed','Cancelled') NOT NULL DEFAULT 'Scheduled',
  notes           TEXT,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (volunteer_id) REFERENCES users(id) ON DELETE SET NULL
);

-- ============================================================
-- ACTIVITY LOG  (audit trail)
-- ============================================================
CREATE TABLE IF NOT EXISTS activity_log (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT,
  action      VARCHAR(255) NOT NULL,
  entity_type VARCHAR(60),
  entity_id   INT,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

-- ============================================================
-- SEED DATA
-- ============================================================

-- Default admin  (password: Admin@1234)
INSERT IGNORE INTO users (first_name, last_name, email, phone, password_hash, role, district) VALUES
('Admin', 'User',     'admin@rmds.org',     '+880100000001', '$2b$10$K7L1OJ45/4Y2nIvhRVpCU.ZecqoqXByD5zsrnkROHgFdKCFdSCBka', 'admin',       'Dhaka'),
('Karim', 'Ahmed',    'karim@example.com',  '+880111111111', '$2b$10$K7L1OJ45/4Y2nIvhRVpCU.ZecqoqXByD5zsrnkROHgFdKCFdSCBka', 'donor',       'Dhaka'),
('Nusrat','Jahan',    'nusrat@example.com', '+880122222222', '$2b$10$K7L1OJ45/4Y2nIvhRVpCU.ZecqoqXByD5zsrnkROHgFdKCFdSCBka', 'volunteer',   'Chittagong'),
('Rahim', 'Mia',      'rahim@example.com',  '+880133333333', '$2b$10$K7L1OJ45/4Y2nIvhRVpCU.ZecqoqXByD5zsrnkROHgFdKCFdSCBka', 'beneficiary', 'Sylhet');
-- All seed accounts share password: Admin@1234

INSERT IGNORE INTO donors (user_id, organization, preferred_type) VALUES (2, 'Karim Textiles Ltd.', 'Cash');
INSERT IGNORE INTO volunteers (user_id, skills, availability, status, hours_served) VALUES (3, 'Logistics, First Aid', 'Full-time', 'Active', 38);
INSERT IGNORE INTO beneficiaries (user_id, disaster_type, family_size, address, status) VALUES (4, 'Flood', 5, 'Sunamganj Sadar, Sylhet', 'Verified');

-- Inventory seed
INSERT IGNORE INTO inventory (name, category, quantity, max_qty, unit, location, status) VALUES
('Rice',            'Food',      2400, 3000, 'bags',   'Dhaka Warehouse',  'good'),
('Drinking Water',  'Water',      580, 2000, 'liters', 'Chittagong Hub',   'low'),
('Medicine Kit',    'Medicine',    85,  500, 'boxes',  'Dhaka Warehouse',  'critical'),
('Winter Blanket',  'Clothing',  1200, 1500, 'pieces', 'Sylhet Center',    'good'),
('Tent',            'Shelter',    340,  600, 'units',  'Chittagong Hub',   'good'),
('Sanitation Kit',  'Equipment',  160,  800, 'kits',   'Rajshahi Store',   'low');

-- Donation seed
INSERT IGNORE INTO donations (donation_ref, user_id, donor_name, type, amount_cash, status, donated_at) VALUES
('D-2041', 2, 'Karim Textiles Ltd.', 'Cash', 50000, 'Verified', '2026-04-27 10:00:00'),
('D-2040', NULL, 'Anonymous',         'Food', NULL,  'Received', '2026-04-26 12:00:00'),
('D-2039', NULL, 'Janata Bank Foundation', 'Cash', 120000, 'Verified', '2026-04-25 09:00:00'),
('D-2038', NULL, 'Nusrat Charity',    'Clothing', NULL, 'Pending', '2026-04-24 14:00:00'),
('D-2037', NULL, 'Al-Arafah Trust',   'Medicine', NULL, 'Verified', '2026-04-23 11:00:00');

-- Relief request seed
INSERT IGNORE INTO relief_requests (request_ref, submitted_by, area_name, district, relief_type, families_affected, urgency, status) VALUES
('R-1048', 4, 'Sunamganj Flood Victims', 'Sylhet',     'Food + Shelter', 120, 'High',     'Approved'),
('R-1047', 4, 'Cox''s Bazar Camp',        'Chittagong', 'Medicine',       85,  'Critical',  'Pending'),
('R-1046', 4, 'Sirajganj Flood Area',     'Rajshahi',   'Food',           200, 'Medium',    'Fulfilled'),
('R-1045', 4, 'Gabura Union',             'Khulna',     'Clean Water',    60,  'High',      'Processing');

-- Distribution seed
INSERT IGNORE INTO distributions (dist_ref, area, relief_type, families_served, volunteer_name, scheduled_date, status) VALUES
('DT-0284', 'Sunamganj Sadar',       'Food Package', 200, 'Sabbir Rahman',   '2026-04-26', 'Completed'),
('DT-0283', 'Cox''s Bazar Camp 3',    'Medicine Kit',  85, 'Farhana Begum',   '2026-04-25', 'Completed'),
('DT-0282', 'Sirajganj Flood Zone',   'Food + Water', 150, 'Md. Tanvir Hasan','2026-04-30', 'In Progress'),
('DT-0281', 'Gabura Union, Khulna',   'Water Tablets', 60, 'Jamal Uddin',     '2026-05-02', 'Scheduled');