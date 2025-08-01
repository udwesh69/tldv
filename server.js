
const express = require("express");
const { spawn } = require("child_process");
const ffmpeg = require("ffmpeg-static");
const path = require("path");
const fs = require("fs");
const puppeteer = require("puppeteer");
const cors = require("cors");

const app = express();
app.use(express.json());
app.use(cors());
app.use(express.static("public"));

let progressData = { percent: 0 };

function parseTimeToSeconds(timeStr) {
  const parts = timeStr.split(':');
  return parseFloat(parts[2]) + parseInt(parts[1]) * 60 + parseInt(parts[0]) * 3600;
}

async function fetchM3U8(meetingUrl) {
  const browser = await puppeteer.launch({ headless: true });
  const page = await browser.newPage();
  let foundLink = null;

  page.on("request", (req) => {
    const url = req.url();
    if (url.includes(".m3u8") && !foundLink) {
      foundLink = url;
    }
  });

  await page.goto(meetingUrl, { waitUntil: "domcontentloaded" });

  const timeout = Date.now() + 10000;
  while (!foundLink && Date.now() < timeout) {
    await new Promise((r) => setTimeout(r, 500));
  }

  await browser.close();
  if (!foundLink) throw new Error("No .m3u8 link found!");
  return foundLink;
}

app.get("/progress", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  const interval = setInterval(() => {
    res.write(`data: ${progressData.percent}\n\n`);
  }, 500);
  req.on("close", () => clearInterval(interval));
});

app.post("/download", async (req, res) => {
  const { url } = req.body;
  progressData.percent = 0;
  let totalDuration = 0;

  try {
    let m3u8Url = url;
    if (!m3u8Url.includes(".m3u8")) {
      m3u8Url = await fetchM3U8(url);
    }

    const outputFile = path.resolve(`temp-${Date.now()}.mp4`);
    console.log(`Downloading from: ${m3u8Url}`);

    const ffmpegProcess = spawn(ffmpeg, ["-i", m3u8Url, "-c", "copy", outputFile]);

    ffmpegProcess.stderr.on("data", (data) => {
      const message = data.toString();

      const durationMatch = message.match(/Duration: (\d+:\d+:\d+\.\d+)/);
      if (durationMatch && totalDuration === 0) {
        totalDuration = parseTimeToSeconds(durationMatch[1]);
      }

      const timeMatch = message.match(/time=(\d+:\d+:\d+\.\d+)/);
      if (timeMatch && totalDuration > 0) {
        const currentTime = parseTimeToSeconds(timeMatch[1]);
        progressData.percent = Math.min(100, ((currentTime / totalDuration) * 100).toFixed(2));
      }
    });

    ffmpegProcess.on("close", () => {
      progressData.percent = 100;
      res.download(outputFile, "video.mp4", () => {
        fs.unlinkSync(outputFile);
        console.log("Download finished. Shutting down server...");
        process.exit(0);
      });
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.listen(3000, () => console.log("Server running on http://localhost:3000"));
