const path = require("path");
const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 2819;

app.use(cors());

// Serve the frontend (../frontend) so the whole site runs from one address
app.use(express.static(path.join(__dirname, "..", "frontend")));

// Helper: fetch JSON and fail clearly if something goes wrong
async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed (${res.status}): ${url}`);
  return res.json();
}

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "WeatherWise backend running" });
});

// Main endpoint: /api/weather?city=Kolkata
app.get("/api/weather", async (req, res) => {
  try {
    const city = (req.query.city || "Kolkata").trim();

    // 1. City name -> coordinates
    const geo = await getJSON(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`
    );
    if (!geo.results || geo.results.length === 0) {
      return res.status(404).json({ error: `City "${city}" not found` });
    }
    const { name, admin1, country_code, latitude, longitude } = geo.results[0];

    // 2. Weather + air quality (fetched at the same time)
    const weatherUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
      `&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,weather_code,wind_speed_10m,uv_index` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunset,uv_index_max` +
      `&timezone=auto&forecast_days=7`;

    const airUrl =
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${latitude}&longitude=${longitude}` +
      `&current=us_aqi,pm10,pm2_5&hourly=us_aqi&timezone=auto&forecast_days=7`;

    const [weather, air] = await Promise.all([getJSON(weatherUrl), getJSON(airUrl)]);

    // 3. Send everything back to the frontend
    res.json({
      location: { name, region: admin1, country: country_code, latitude, longitude },
      current: weather.current,
      hourly: weather.hourly,
      daily: weather.daily,
      air: air.current,
      airHourly: air.hourly,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Something went wrong fetching weather data" });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});