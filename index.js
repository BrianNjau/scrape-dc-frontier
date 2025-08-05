const puppeteer = require("puppeteer");
const fs = require("fs").promises;

class MapDataScraper {
  constructor(options = {}) {
    this.options = {
      headless: false, // Set to true for production
      timeout: 30000,
      delay: 2000, // Delay between clicks
      ...options,
    };
    this.browser = null;
    this.page = null;
  }

  async init() {
    console.log("Initializing browser...");
    this.browser = await puppeteer.launch({
      headless: this.options.headless,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
      defaultViewport: { width: 1280, height: 720 },
    });

    this.page = await this.browser.newPage();

    // Set user agent to avoid detection
    await this.page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36"
    );

    // Set longer timeout for network requests
    await this.page.setDefaultTimeout(this.options.timeout);
  }

  async navigateToPage(url) {
    console.log(`Navigating to: ${url}`);
    await this.page.goto(url, {
      waitUntil: "networkidle2",
      timeout: this.options.timeout,
    });

    // Wait for the map to load
    console.log("Waiting for map to load...");
    await this.page.waitForSelector(".mapboxgl-map", {
      timeout: this.options.timeout,
    });
  }

  async findMapMarkers() {
    console.log("Finding map markers...");

    // Wait for markers to be present
    await this.page.waitForSelector(
      ".dpc-marker.mapboxgl-marker.mapboxgl-marker-anchor-center",
      { timeout: this.options.timeout }
    );

    // Get all marker elements
    const markers = await this.page.$$(
      ".dpc-marker.mapboxgl-marker.mapboxgl-marker-anchor-center"
    );
    console.log(`Found ${markers.length} markers`);

    return markers;
  }

  async clickMarkerAndExtractData(marker, index) {
    try {
      console.log(`Clicking marker ${index + 1}...`);

      // Scroll marker into view and click
      await marker.scrollIntoView();
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await marker.click();

      // Wait for the drawer to appear
      console.log("Waiting for drawer to open...");
      await this.page.waitForSelector(".ant-drawer.ant-drawer-right", {
        timeout: 10000,
      });

      // Wait a bit more for content to load
      await new Promise((resolve) => setTimeout(resolve, this.options.delay));

      // Extract data from the drawer
      const drawerData = await this.page.evaluate(() => {
        const drawer = document.querySelector(".ant-drawer.ant-drawer-right");
        if (!drawer) return null;

        // Extract various data points - customize based on your needs
        const data = {
          title: "",
          content: "",
          details: {},
          rawHTML: drawer.innerHTML,
        };

        // Try to extract title
        const titleElement =
          //   drawer.querySelector(".ant-drawer-title") ||  not so useful, all titles named practice details
          drawer.querySelector("h1, h2, h3, h4") ||
          drawer.querySelector('[class*="title"]');
        if (titleElement) {
          data.title = titleElement.textContent.trim();
        }

        // Try to extract main content
        const contentElement =
          drawer.querySelector(".ant-drawer-body") ||
          drawer.querySelector('[class*="content"]') ||
          drawer.querySelector(".ant-drawer-wrapper-body");
        if (contentElement) {
          data.content = contentElement.textContent.trim();
        }

        // Extract structured data from common elements
        const detailElements = drawer.querySelectorAll(
          '[class*="detail"], [class*="info"], .ant-descriptions-item'
        );
        detailElements.forEach((element, i) => {
          const label = element.querySelector(
            '[class*="label"], .ant-descriptions-item-label'
          );
          const value = element.querySelector(
            '[class*="value"], .ant-descriptions-item-content'
          );

          if (label && value) {
            data.details[label.textContent.trim()] = value.textContent.trim();
          } else {
            data.details[`item_${i}`] = element.textContent.trim();
          }
        });

        return data;
      });

      console.log(
        `Extracted data for marker ${index + 1}:`,
        drawerData?.title || "No title"
      );

      // Close the drawer by clicking outside or using close button
      await this.closeDrawer();

      return drawerData;
    } catch (error) {
      console.error(`Error processing marker ${index + 1}:`, error.message);
      await this.closeDrawer(); // Try to close drawer even if error occurred
      return null;
    }
  }

  async closeDrawer() {
    try {
      // Try to find and click close button
      const closeButton = await this.page.$(".ant-drawer-close");
      if (closeButton) {
        await closeButton.click();
      } else {
        // If no close button, try clicking outside the drawer
        await this.page.click("body", { offset: { x: 100, y: 100 } });
      }

      // Wait for drawer to close
      await this.page.waitForFunction(
        () => {
          const drawer = document.querySelector(".ant-drawer.ant-drawer-right");
          return (
            !drawer ||
            drawer.style.transform === "translateX(100%)" ||
            drawer.style.display === "none" ||
            !drawer.offsetParent
          );
        },
        { timeout: 5000 }
      );

      await new Promise((resolve) => setTimeout(resolve, 1000)); // Brief pause
    } catch (error) {
      console.log("Could not close drawer properly:", error.message);
    }
  }

  async scrapeAllMarkers(url) {
    const allData = [];

    try {
      await this.init();
      await this.navigateToPage(url);

      const markers = await this.findMapMarkers();
      //if you need only specific number of markers, please stop the loop by specifying the limit
      for (let i = 0; i < markers.length; i++) {
        const data = await this.clickMarkerAndExtractData(markers[i], i);
        if (data) {
          allData.push({
            markerIndex: i + 1,
            timestamp: new Date().toISOString(),
            ...data,
          });
        }

        // Add delay between markers to avoid overwhelming the server
        if (i < markers.length - 1) {
          await new Promise((resolve) =>
            setTimeout(resolve, this.options.delay)
          );
        }
      }
    } finally {
      if (this.browser) {
        await this.browser.close();
      }
    }

    return allData;
  }

  async saveDataToFile(data, filename = "scraped_data.json") {
    console.log(`Saving data to ${filename}...`);
    await fs.writeFile(filename, JSON.stringify(data, null, 2));
    console.log(`Data saved successfully to ${filename}`);
  }
}

// Usage example
async function main() {
  const scraper = new MapDataScraper({
    headless: false, // Set to true for production
    timeout: 30000,
    delay: 3000, // 3 second delay between clicks
  });

  try {
    const url = "https://mapper.dpcfrontier.com/"; // Replace with your target URL
    console.log("Starting scraping process...");

    const scrapedData = await scraper.scrapeAllMarkers(url);

    console.log(`Successfully scraped ${scrapedData.length} markers`);

    // Save to JSON file
    await scraper.saveDataToFile(scrapedData);

    // Also save as CSV for easier analysis
    if (scrapedData.length > 0) {
      const csv = convertToCSV(scrapedData);
      await fs.writeFile("scraped_data.csv", csv);
      console.log("Data also saved as CSV");
    }
  } catch (error) {
    console.error("Scraping failed:", error);
  }
}

// Utility function to convert JSON to CSV
function convertToCSV(data) {
  if (!data.length) return "";

  const headers = ["markerIndex", "timestamp", "title", "content"];
  const detailKeys = new Set();

  // Collect all possible detail keys
  data.forEach((item) => {
    if (item.details) {
      Object.keys(item.details).forEach((key) => detailKeys.add(key));
    }
  });

  const allHeaders = [...headers, ...Array.from(detailKeys)];

  const csvRows = [
    allHeaders.join(","), // Header row
    ...data.map((item) => {
      const row = [
        item.markerIndex || "",
        item.timestamp || "",
        (item.title || "").replace(/"/g, '""'),
        (item.content || "").replace(/"/g, '""'),
      ];

      // Add detail values
      detailKeys.forEach((key) => {
        const value = item.details?.[key] || "";
        row.push(value.toString().replace(/"/g, '""'));
      });

      return row.map((field) => `"${field}"`).join(",");
    }),
  ];

  return csvRows.join("\n");
}

// Run the scraper
if (require.main === module) {
  main().catch(console.error);
}

module.exports = MapDataScraper;
