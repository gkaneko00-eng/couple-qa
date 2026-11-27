// Supabase の接続情報。空のままだとモックモード（この端末の localStorage のみで動作）になる。
// anon key は公開前提の鍵（守るのは RLS）。service_role key は絶対にここへ入れないこと。
export const SUPABASE_URL = "https://yrktwpomajlswcgeaamy.supabase.co";
export const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inlya3R3cG9tYWpsc3djZ2VhYW15Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU3OTAwODEsImV4cCI6MjExMTM2NjA4MX0.jp24YHKoVrc79uQXPttTTTPeqjx3gbq6iI07fZFHDVQ";
