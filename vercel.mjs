const marketViewProjectId = "prj_zHevUQyfTdlThslefhrFFmGBmQ7U";

export const config = {
  "version": 2,
  "builds": [
    {
      "src": "api/app.js",
      "use": "@vercel/node"
    },
    {
      "src": "api/market-view/run.js",
      "use": "@vercel/node",
      "config": {
        "maxDuration": 300
      }
    },
    {
      "src": "api/market-view/daily.js",
      "use": "@vercel/node",
      "config": {
        "maxDuration": 300
      }
    },
    {
      "src": "api/**/*.js",
      "use": "@vercel/node"
    },
    {
      "src": "public/**",
      "use": "@vercel/static"
    }
  ],
  "routes": [
    {
      "src": "/api/atlas-status",
      "dest": "/api/atlas-status.js"
    },
    {
      "src": "/api/health",
      "dest": "/api/health.js"
    },
    {
      "src": "/api/market-trends",
      "dest": "/api/market-trends.js"
    },
    {
      "src": "/api/market-view/run",
      "dest": "/api/market-view/run.js"
    },
    {
      "src": "/api/market-view/daily-fallback",
      "dest": "/api/market-view/daily-fallback.js"
    },
    {
      "src": "/api/market-view/daily",
      "dest": "/api/market-view/daily.js"
    },
    {
      "src": "/api/market-view/snapshots",
      "dest": "/api/market-view/snapshots.js"
    },
    {
      "src": "/api/market-view/snapshots/([^/]+)/assets/([^/]+)",
      "dest": "/api/market-view/snapshots/[id]/assets/[file].js?id=$1&file=$2"
    },
    {
      "src": "/api/market-view/snapshots/([^/]+)",
      "dest": "/api/market-view/snapshots/[id].js?id=$1"
    },
    {
      "src": "/",
      "dest": "/api/app.js"
    },
    {
      "src": "/index.html",
      "dest": "/api/app.js"
    },
    {
      "src": "/(.*)",
      "dest": "/public/$1"
    }
  ]
};

// Both Vercel projects build from main. Only Market View owns this cron.
if (process.env.VERCEL_PROJECT_ID === marketViewProjectId) {
  config.crons = [{ path: "/api/market-view/daily-fallback", schedule: "0 1 * * *" }];
}
