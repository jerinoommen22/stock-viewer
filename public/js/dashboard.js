// Initialize Socket.IO connection
const socket = io();

// DOM Elements
const stocksGrid = document.getElementById('stocks-grid');
const loading = document.getElementById('loading');
const marketStatus = document.getElementById('market-status');
const dateTime = document.getElementById('date-time');
const weatherTemp = document.getElementById('weather-temp');
const weatherCondition = document.getElementById('weather-condition');
const weatherIconEl = document.querySelector('.weather-icon');
const marketClosedBanner = document.getElementById('market-closed-banner');
const connectionStatus = document.getElementById('connection-status');
const stockCountEl = document.getElementById('stock-count');
const lastUpdatedEl = document.getElementById('last-updated');
const marketSummaryEl = document.getElementById('market-summary');

// Spotify Player Elements (removed - no UI on dashboard)

// State
let currentStocks = [];
let isConnected = false;
let charts = {}; // Store chart instances

// Spotify State
let spotifyPlayerInstance = null;
let spotifyDeviceId = null;
let spotifyAccessToken = null;
let spotifyCurrentTrack = null;
let spotifyIsPlaying = false;
let spotifyConfig = null;

// Format price with proper decimals
function formatPrice(price) {
    return parseFloat(price).toFixed(2);
}

// Format large numbers (market cap, volume)
function formatLargeNumber(num) {
    if (!num || num === 0) return 'N/A';
    if (num >= 1e12) return (num / 1e12).toFixed(2) + 'T';
    if (num >= 1e9) return (num / 1e9).toFixed(2) + 'B';
    if (num >= 1e6) return (num / 1e6).toFixed(2) + 'M';
    if (num >= 1e3) return (num / 1e3).toFixed(2) + 'K';
    return num.toFixed(0);
}

// Format ratio (P/E, Beta, etc.)
function formatRatio(num) {
    if (!num || num === null || num === undefined) return 'N/A';
    return parseFloat(num).toFixed(2);
}

// Format percentage
function formatPercentage(num) {
    if (!num || num === null || num === undefined) return 'N/A';
    return (parseFloat(num) * 100).toFixed(2) + '%';
}

// Format change value with sign
function formatChange(change) {
    const formatted = Math.abs(parseFloat(change)).toFixed(2);
    return change >= 0 ? `+$${formatted}` : `-$${formatted}`;
}

// Format percent change with sign
function formatPercentChange(percent) {
    const formatted = parseFloat(percent).toFixed(2);
    return percent >= 0 ? `+${formatted}%` : `${formatted}%`;
}

// Get arrow icon based on change
function getArrowIcon(change) {
    if (change > 0) return '▲';
    if (change < 0) return '▼';
    return '▬';
}

// Get card class based on change
function getCardClass(change) {
    if (change > 0) return 'positive';
    if (change < 0) return 'negative';
    return 'neutral';
}

function getChangeLabel(change) {
    if (change > 0) return 'Up today';
    if (change < 0) return 'Down today';
    return 'Flat';
}

function formatTimestamp(date = new Date()) {
    return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
}

function updateSummary(stocks) {
    if (stockCountEl) stockCountEl.textContent = String(stocks.length);
    if (lastUpdatedEl) lastUpdatedEl.textContent = formatTimestamp();
    if (!marketSummaryEl) return;
    if (!stocks.length) {
        marketSummaryEl.textContent = 'Add tickers in settings to get started';
        return;
    }
    const loaded = stocks.filter(s => !isErrored(s));
    const up = loaded.filter(s => s.change > 0).length;
    const down = loaded.filter(s => s.change < 0).length;
    const flat = loaded.length - up - down;
    const unavailable = stocks.length - loaded.length;
    const parts = [`<span class="up">${up} up</span>`, `<span class="down">${down} down</span>`];
    if (flat) parts.push(`<span class="flat">${flat} flat</span>`);
    if (unavailable) parts.push(`<span class="flat">${unavailable} unavailable</span>`);
    marketSummaryEl.innerHTML = parts.join('<span class="sep">·</span>');
}

function renderEmptyState() {
    stocksGrid.setAttribute('data-count', '0');
    stocksGrid.removeAttribute('data-layout');
    stocksGrid.innerHTML = `
        <div class="empty-state">
            <div class="empty-icon" aria-hidden="true">
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none"><path d="M4 16l5-6 4 4 7-9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 5h6v6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </div>
            <h2>No stocks configured</h2>
            <p>Add a few tickers to turn this screen into a live market dashboard.</p>
            <a class="btn btn-primary" href="/config.html">Open settings</a>
        </div>`;
}

// Chart colours match the card accents
const CHART_COLORS = {
    up:   { line: '#22c55e', fill: 'rgba(34, 197, 94, 0.22)' },
    down: { line: '#f87171', fill: 'rgba(248, 113, 113, 0.20)' },
};

// Chart text scales with the rest of the TV layout (root font size)
function chartFontSize() {
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return Math.round(root * 0.7);
}

function chartLabels(history) {
    return history.timestamps.map(t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
}

function isUptrend(prices) {
    return prices[prices.length - 1] >= prices[0];
}

// Create chart for a stock
function createChart(canvas, stock) {
    const history = stock.history;
    if (!history || !history.prices || history.prices.length === 0) {
        return null;
    }

    const isPositive = isUptrend(history.prices);
    const palette = isPositive ? CHART_COLORS.up : CHART_COLORS.down;
    const fontSize = chartFontSize();
    const tickColor = '#8a96a3';
    // Dense layouts (many stocks) have little room: draw a clean sparkline without axes
    const sparkline = (stocksGrid.dataset.layout || '').includes('dense');

    const chart = new Chart(canvas.getContext('2d'), {
        type: 'line',
        data: {
            labels: chartLabels(history),
            datasets: [{
                data: history.prices,
                borderColor: palette.line,
                // Gradient is built from the live chart area so it follows resizes
                backgroundColor: (context) => {
                    const { ctx, chartArea } = context.chart;
                    if (!chartArea) return palette.fill;
                    const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                    gradient.addColorStop(0, palette.fill);
                    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
                    return gradient;
                },
                borderWidth: 2.5,
                fill: true,
                // Monotone interpolation never overshoots the data points,
                // so the line cannot suggest a dip or spike that did not happen
                cubicInterpolationMode: 'monotone',
                pointRadius: 0,
                pointHoverRadius: 5,
                pointHoverBackgroundColor: palette.line,
                pointHoverBorderColor: '#ffffff',
                pointHoverBorderWidth: 2,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            layout: { padding: { top: 6, right: 2 } },
            plugins: {
                legend: { display: false },
                tooltip: {
                    mode: 'index',
                    intersect: false,
                    backgroundColor: 'rgba(18, 24, 33, 0.96)',
                    titleColor: '#ffffff',
                    bodyColor: '#b7c2cf',
                    borderColor: 'rgba(255, 255, 255, 0.12)',
                    borderWidth: 1,
                    padding: 12,
                    titleFont: { size: fontSize },
                    bodyFont: { size: fontSize },
                    displayColors: false,
                    callbacks: {
                        label: (context) => '$' + context.parsed.y.toFixed(2)
                    }
                }
            },
            scales: {
                x: {
                    display: !sparkline,
                    grid: { display: false },
                    border: { display: false },
                    ticks: {
                        color: tickColor,
                        font: { size: fontSize },
                        maxRotation: 0,
                        autoSkipPadding: 20
                    }
                },
                y: {
                    display: !sparkline,
                    position: 'right',
                    grace: '10%',
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    border: { display: false },
                    ticks: {
                        color: tickColor,
                        font: { size: fontSize },
                        maxTicksLimit: 4,
                        // Cheap stocks need decimals or neighbouring ticks look identical
                        callback: (value) => '$' + (Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(2))
                    }
                }
            },
            interaction: { intersect: false, mode: 'index' }
        }
    });
    chart.$trend = isPositive;
    return chart;
}

// Refresh a chart in place (no flicker); rebuild only if the trend colour flips
function refreshChart(canvas, stock) {
    const existing = charts[stock.ticker];
    const prices = stock.history.prices;
    if (existing && existing.$trend === isUptrend(prices)) {
        existing.data.labels = chartLabels(stock.history);
        existing.data.datasets[0].data = prices;
        existing.update();
        return;
    }
    if (existing) existing.destroy();
    charts[stock.ticker] = createChart(canvas, stock);
}

function hasHistory(stock) {
    return Boolean(stock.history && stock.history.prices && stock.history.prices.length > 0);
}

// A quote the server could not load comes back with an `error` flag
function isErrored(stock) {
    return Boolean(stock.error);
}

// Cards are rebuilt from scratch whenever this changes (ticker, error state, chart availability)
function cardSignature(stock) {
    return `${stock.ticker}|${isErrored(stock) ? 'err' : 'ok'}|${hasHistory(stock) ? 'chart' : 'nochart'}`;
}

function changeHTML(stock) {
    return `
        <span class="change-pill">
            <span class="change-arrow">${getArrowIcon(stock.change)}</span>
            <span>${formatChange(stock.change)} (${formatPercentChange(stock.changePercent)})</span>
        </span>
        <span class="stock-session">Today</span>
    `;
}

// Where the current price sits between the 52-week low and high
function rangeHTML(stock) {
    const m = stock.metrics || {};
    const low = Number(m.yearLow);
    const high = Number(m.yearHigh);
    const price = Number(stock.price);
    if (!(high > low) || !isFinite(price)) return '';
    const pct = Math.min(100, Math.max(0, ((price - low) / (high - low)) * 100)).toFixed(1);
    return `
        <div class="detail-range">
            <span class="detail-label">52-week range</span>
            <div class="range-row">
                <span class="range-val">$${formatPrice(low)}</span>
                <div class="range-track" role="img" aria-label="Price is ${Math.round(pct)}% of the way from the 52-week low to the high">
                    <span class="range-fill" style="width: ${pct}%"></span>
                    <span class="range-marker" style="left: ${pct}%"></span>
                </div>
                <span class="range-val">$${formatPrice(high)}</span>
            </div>
        </div>`;
}

// Detail grid, in priority order (compact layouts only show the first few)
function detailsHTML(stock) {
    const m = stock.metrics || {};
    const items = [
        ['Open', `$${formatPrice(stock.open)}`],
        ['High', `$${formatPrice(stock.high)}`],
        ['Low', `$${formatPrice(stock.low)}`],
        ['Prev Close', `$${formatPrice(stock.previousClose)}`],
    ];
    if (m.peRatio) items.push(['P/E Ratio', formatRatio(m.peRatio)]);
    if (m.marketCap) items.push(['Mkt Cap', `$${formatLargeNumber(m.marketCap)}`]);
    if (m.dividendYield) items.push(['Div Yield', formatPercentage(m.dividendYield)]);
    if (m.eps) items.push(['EPS', `$${formatRatio(m.eps)}`]);
    if (m.beta) items.push(['Beta', formatRatio(m.beta)]);

    return items.map(([label, value]) => `
        <div class="detail-item"><span class="detail-label">${label}</span><span class="detail-value">${value}</span></div>`
    ).join('') + rangeHTML(stock);
}

// Create stock card HTML
function createStockCard(stock) {
    const errored = isErrored(stock);
    const name = stock.name || stock.ticker;
    const header = (badge) => `
            <div class="stock-header">
                <div class="stock-identity">
                    <div class="stock-ticker">${stock.ticker}</div>
                    <div class="stock-name" title="${name}">${name}</div>
                </div>
                <div class="stock-badge">${badge}</div>
            </div>`;

    if (errored) {
        return `
        <article class="stock-card neutral errored" data-ticker="${stock.ticker}" data-sig="${cardSignature(stock)}">
            ${header('No data')}
            <div class="stock-price-row"><div class="stock-price">&mdash;</div></div>
            <div class="stock-error-note">Couldn't load a quote for ${stock.ticker}. Check the symbol and your API key.</div>
        </article>`;
    }

    return `
        <article class="stock-card ${getCardClass(stock.change)}" data-ticker="${stock.ticker}" data-sig="${cardSignature(stock)}">
            ${header(getChangeLabel(stock.change))}
            <div class="stock-price-row">
                <div class="stock-price" data-price="${stock.price}">$${formatPrice(stock.price)}</div>
            </div>
            <div class="stock-change">${changeHTML(stock)}</div>
            ${hasHistory(stock) ? `
            <div class="stock-chart-container">
                <canvas id="chart-${stock.ticker}" class="stock-chart" aria-label="${stock.ticker} 7 day price chart" role="img"></canvas>
            </div>
            ` : `
            <div class="stock-chart-container empty">
                <span>Chart unavailable</span>
            </div>
            `}
            <div class="stock-details">${detailsHTML(stock)}</div>
        </article>
    `;
}

// Flash the price briefly when it ticks up or down
function flashPrice(el, previous, next) {
    if (!isFinite(previous) || previous === next) return;
    el.classList.remove('tick-up', 'tick-down');
    void el.offsetWidth; // restart the animation if it is already running
    el.classList.add(next > previous ? 'tick-up' : 'tick-down');
}

// Update an existing stock card in place
function updateStockCard(stock) {
    const card = document.querySelector(`.stock-card[data-ticker="${stock.ticker}"]`);
    if (!card || isErrored(stock)) return;

    card.className = `stock-card ${getCardClass(stock.change)}`;
    const badge = card.querySelector('.stock-badge');
    if (badge) badge.textContent = getChangeLabel(stock.change);

    const priceEl = card.querySelector('.stock-price');
    const previousPrice = parseFloat(priceEl.dataset.price);
    priceEl.textContent = `$${formatPrice(stock.price)}`;
    priceEl.dataset.price = stock.price;
    flashPrice(priceEl, previousPrice, Number(stock.price));

    card.querySelector('.stock-change').innerHTML = changeHTML(stock);

    if (hasHistory(stock)) {
        const canvas = document.getElementById(`chart-${stock.ticker}`);
        if (canvas) refreshChart(canvas, stock);
    }

    const detailsContainer = card.querySelector('.stock-details');
    if (detailsContainer) detailsContainer.innerHTML = detailsHTML(stock);
}

// Card arrangement for a given number of stocks (see the layout notes in styles.css)
function layoutFor(count) {
    if (count === 2 || count === 3) return 'tall';
    if (count >= 9) return 'wide dense';
    return 'wide';
}

// Render all stocks
function renderStocks(stocks) {
    if (!stocks || stocks.length === 0) {
        renderEmptyState();
        updateSummary([]);
        currentStocks = [];
        return;
    }
    
    // Set grid layout based on stock count
    stocksGrid.setAttribute('data-count', stocks.length);
    stocksGrid.setAttribute('data-layout', layoutFor(stocks.length));
    
    // Rebuild the grid when tickers, their order, or a card's state (error / chart) changed;
    // otherwise just update the cards in place
    const existingSigs = Array.from(document.querySelectorAll('.stock-card')).map(card => card.dataset.sig);
    const newSigs = stocks.map(cardSignature);
    const needsRerender = JSON.stringify(existingSigs) !== JSON.stringify(newSigs);

    if (needsRerender) {
        // Destroy all existing charts
        Object.values(charts).forEach(chart => {
            if (chart) chart.destroy();
        });
        charts = {};
        
        // Full re-render
        stocksGrid.innerHTML = stocks.map(stock => createStockCard(stock)).join('');
        
        // Create charts after DOM is ready
        setTimeout(() => {
            stocks.forEach(stock => {
                if (stock.history) {
                    const canvas = document.getElementById(`chart-${stock.ticker}`);
                    if (canvas) {
                        charts[stock.ticker] = createChart(canvas, stock);
                    }
                }
            });
        }, 100);
    } else {
        // Update existing cards
        stocks.forEach(stock => updateStockCard(stock));
    }
    
    currentStocks = stocks;
    updateSummary(stocks);
}

// Update market status
function updateMarketStatus(status) {
    if (!status) return;
    
    marketStatus.textContent = status.message;
    marketStatus.className = `market-status ${status.isOpen ? 'open' : 'closed'}`;
    
    // Show/hide market closed banner
    if (status.isOpen) {
        marketClosedBanner.classList.add('hidden');
    } else {
        marketClosedBanner.classList.remove('hidden');
    }
}

// Update date and time
function updateDateTime() {
    const now = new Date();
    const time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    const [clock, meridiem] = time.split(' ');
    const date = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    dateTime.innerHTML = `<span class="clock-time">${clock}<small>${meridiem || ''}</small></span><span class="clock-date">${date}</span>`;
}

// Update weather
function updateWeather(weather) {
    if (!weather) return;
    
    weatherTemp.textContent = `${weather.temperature}°F`;
    weatherCondition.textContent = weather.description || weather.condition || 'Weather unavailable';
    
    // Set weather icon (emoji, or an image URL). Always look the container up fresh:
    // a stale <img> reference used to throw here and abort the rest of handleUpdate.
    if (weather.icon && weatherIconEl) {
        if (/^(https?:)?\/\//.test(weather.icon) || weather.icon.startsWith('/')) {
            weatherIconEl.innerHTML = '<img src="" alt="" />';
            const img = weatherIconEl.querySelector('img');
            img.src = weather.icon;
            img.alt = weather.description || 'Weather';
        } else {
            weatherIconEl.innerHTML = `<span aria-hidden="true">${weather.icon}</span>`;
        }
    }
}

// Handle data update from server
function handleUpdate(data) {
    // Hide loading indicator
    loading.classList.add('hidden');
    
    // Update stocks
    if (data.stocks) {
        renderStocks(data.stocks);
    } else {
        updateSummary(currentStocks);
    }
    
    // Update weather
    if (data.weather) {
        updateWeather(data.weather);
    }
    
    // Update market status
    if (data.marketStatus) {
        updateMarketStatus(data.marketStatus);
    }

    if (lastUpdatedEl) {
        lastUpdatedEl.textContent = formatTimestamp();
    }
}

// Socket.IO event handlers
socket.on('connect', () => {
    console.log('Connected to server');
    isConnected = true;
    connectionStatus.classList.add('hidden');
});

socket.on('disconnect', () => {
    console.log('Disconnected from server');
    isConnected = false;
    connectionStatus.classList.remove('hidden');
});

socket.on('update', handleUpdate);

socket.on('configChanged', () => {
    // Show a brief notification
    const notification = document.createElement('div');
    notification.textContent = 'Updating dashboard...';
    notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background: rgba(18,24,33,0.96);
        color: var(--text-primary);
        padding: 0.85rem 1rem;
        border-radius: 10px;
        font-weight: 600;
        font-size: 0.9rem;
        z-index: 10000;
        border: 1px solid rgba(255,255,255,0.12);
        box-shadow: 0 10px 30px rgba(0,0,0,0.4);
        backdrop-filter: blur(8px);
    `;
    document.body.appendChild(notification);
    
    socket.emit('requestUpdate');
    
    const removeNotification = () => {
        notification.style.opacity = '0';
        notification.style.transition = 'opacity 0.2s ease';
        setTimeout(() => notification.remove(), 200);
    };
    socket.once('update', removeNotification);
    setTimeout(removeNotification, 4000);
});

socket.on('connect_error', (error) => {
    console.error('Connection error:', error);
    connectionStatus.classList.remove('hidden');
});

// Initialize
function init() {
    // Update date/time every second
    updateDateTime();
    setInterval(updateDateTime, 1000);
    
    // Request initial update if not received yet
    setTimeout(() => {
        if (currentStocks.length === 0) {
            socket.emit('requestUpdate');
        }
    }, 2000);
}

// Start the application
init();

// Handle page visibility change to reconnect when page becomes visible
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !isConnected) {
        socket.connect();
    }
});

// Spotify Functions
async function loadSpotifyConfig() {
    try {
        const response = await fetch('/api/config');
        if (!response.ok) return;
        const config = await response.json();
        spotifyConfig = config.spotify;
        
        if (spotifyConfig && spotifyConfig.enabled && spotifyConfig.accessToken && spotifyConfig.selectedItem) {
            spotifyAccessToken = spotifyConfig.accessToken;
            await initializeSpotifyPlayer();
        }
    } catch (error) {
        console.error('Error loading Spotify config:', error);
    }
}

async function initializeSpotifyPlayer() {
    if (!window.Spotify) {
        console.error('Spotify Web Playback SDK not loaded');
        return;
    }

    try {
        spotifyPlayerInstance = new Spotify.Player({
            name: 'Stock Viewer Player',
            getOAuthToken: cb => {
                cb(spotifyAccessToken);
            },
            volume: 0.5
        });

        // Error handling
        spotifyPlayerInstance.addListener('initialization_error', ({message}) => {
            console.error('Spotify initialization error:', message);
        });

        spotifyPlayerInstance.addListener('authentication_error', ({message}) => {
            console.error('Spotify authentication error:', message);
        });

        spotifyPlayerInstance.addListener('account_error', ({message}) => {
            console.error('Spotify account error:', message);
        });

        // Ready
        spotifyPlayerInstance.addListener('ready', ({device_id}) => {
            console.log('Spotify player ready with device ID:', device_id);
            spotifyDeviceId = device_id;
            
            // Auto-play the selected item (no UI controls on dashboard)
            if (spotifyConfig && spotifyConfig.selectedItem) {
                playSpotifyItem(spotifyConfig.selectedItem);
            }
        });

        // Not ready
        spotifyPlayerInstance.addListener('not_ready', ({device_id}) => {
            console.log('Spotify device has gone offline:', device_id);
        });

        // Player state changed
        spotifyPlayerInstance.addListener('player_state_changed', state => {
            if (!state) return;
            
            spotifyIsPlaying = !state.paused;
            
            const track = state.track_window.current_track;
            if (track) {
                spotifyCurrentTrack = track;
            }
        });

        // Connect to the player
        await spotifyPlayerInstance.connect();
    } catch (error) {
        console.error('Error initializing Spotify player:', error);
    }
}

async function playSpotifyItem(item) {
    if (!spotifyDeviceId || !spotifyAccessToken) {
        console.log('Spotify not initialized yet, will retry...');
        // Retry after a short delay
        setTimeout(() => {
            if (spotifyDeviceId && spotifyAccessToken) {
                playSpotifyItem(item);
            }
        }, 1000);
        return;
    }

    try {
        const response = await fetch(`https://api.spotify.com/v1/me/player/play?device_id=${spotifyDeviceId}`, {
            method: 'PUT',
            headers: {
                'Authorization': `Bearer ${spotifyAccessToken}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                context_uri: item.type === 'playlist' ? item.uri : null,
                uris: item.type === 'track' ? [item.uri] : null
            })
        });

        if (!response.ok) {
            const error = await response.text();
            console.error('Error playing Spotify item:', error);
        } else {
            spotifyIsPlaying = true;
            console.log('Spotify playback started:', item.name);
        }
    } catch (error) {
        console.error('Error playing Spotify:', error);
    }
}

// Player controls removed from dashboard - only on config page

// Listen for config changes to update Spotify
socket.on('configChanged', async () => {
    await loadSpotifyConfig();
});

// Initialize Spotify when page loads
window.addEventListener('load', () => {
    // Wait for Spotify SDK to load
    if (window.Spotify) {
        loadSpotifyConfig();
    } else {
        // Wait for SDK ready callback
        window.onSpotifyWebPlaybackSDKReady = () => {
            loadSpotifyConfig();
        };
        // Also retry after a delay as fallback
        setTimeout(() => {
            if (window.Spotify) {
                loadSpotifyConfig();
            }
        }, 2000);
    }
});

