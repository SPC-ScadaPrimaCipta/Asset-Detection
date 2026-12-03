-- Seed initial SUPERADMIN account for fresh Offline-Tagflow installations
-- Login email: superadmin@tagflow.local
-- Default password (verified against lib/auth.ts scrypt): Tagflow@2026!
INSERT INTO users (name, email, password_hash, role)
VALUES (
  'Super Admin',
  'superadmin@tagflow.local',
  '24faf5127d1bbacf8bba6cf0b5c08e24:5ff66d6484adcb9c5073e94631e159871cd266f31a843580824118d5bf129fa0a433b5556ccafd387906b51a5ea694dce0551ef33538b79d6847efa3569a4138',
  'SUPERADMIN'
)
ON CONFLICT (email) DO NOTHING;
