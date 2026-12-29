import { connect } from '@here-io/studio';
import './styles.css';

/** @typedef {{ symbol: string, price: number, currency: string, source: string }} Quote */
/** @typedef {{ type?: string, id?: { ticker?: string } }} InstrumentContext */

const quoteEl = document.querySelector('#quote');
const refreshButton = document.querySelector('#refresh');
const staleNotice = document.querySelector('#stale-notice');
const contextNote = document.querySelector('#context-note');
const app = document.querySelector('#app');

let staleTimer;

function showState(state) {
    app.dataset.state = state;
    quoteEl.setAttribute('aria-busy', String(state === 'loading'));
    syncThemePresentation();
}

function syncThemePresentation() {
    const computed = getComputedStyle(document.documentElement);
    quoteEl.style.color = computed.getPropertyValue('--color-text').trim();
    refreshButton.style.color = computed.getPropertyValue('--color-primary-foreground').trim();
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string} */
function isDisplayString(value) {
    return typeof value === 'string' && value.trim().length > 0 && value !== 'null' && value !== 'undefined';
}

/** @param {unknown} value @returns {Quote} */
function sanitizeQuote(value) {
    if (!isRecord(value) ||
        !isDisplayString(value.symbol) ||
        typeof value.price !== 'number' || !Number.isFinite(value.price) ||
        !isDisplayString(value.currency) ||
        !isDisplayString(value.source)) {
        throw Object.assign(new Error('The quote response was incomplete.'), { code: 'ERROR_STUDIO_INVALID_RESPONSE' });
    }
    return {
        symbol: value.symbol.trim(),
        price: value.price,
        currency: value.currency.trim(),
        source: value.source.trim(),
    };
}

/** @param {string} message @param {string} code */
function setFailure(message, code) {
    quoteEl.textContent = message;
    quoteEl.setAttribute('data-error-code', code);
    showState('error');
}

/** @param {unknown} error @returns {{ message: string, code: string }} */
function friendlyError(error) {
    const candidate = isRecord(error) ? error : {};
    const code = typeof candidate.code === 'string' && candidate.code.length > 0
        ? candidate.code
        : 'ERROR_STUDIO_REQUEST_FAILED';
    let message = 'We couldn’t load the quote. Please try again.';
    if (code === 'ERROR_STUDIO_CONNECTOR_USER_NOT_AUTHORIZED') {
        message = 'Connect HERE Studio Connector in Manage Connectors, then try again.';
    } else if (code === 'ERROR_STUDIO_CONNECTORS_UNAVAILABLE') {
        message = 'Open this widget in HERE Enterprise Browser, then try again.';
    } else if (code === 'ERROR_STUDIO_CONNECTORS_NOT_ENABLED') {
        message = 'This widget is not set up to use connectors. Please contact your administrator.';
    } else if (code === 'ERROR_STUDIO_CONNECTOR_NOT_ASSIGNED') {
        message = 'You don’t have access to the quote connector. Please contact your administrator.';
    } else if (code === 'ERROR_STUDIO_CONNECTOR_NOT_FOUND') {
        message = 'The quote service is unavailable. Please try again later.';
    } else if (code === 'ERROR_STUDIO_CONNECTOR_RESPONSE_TOO_LARGE') {
        message = 'The quote response was too large. Please try again later.';
    }
    return { message, code };
}

function clearStaleTimer() {
    if (staleTimer !== undefined) {
        window.clearTimeout(staleTimer);
        staleTimer = undefined;
    }
    staleNotice.classList.remove('is-visible');
}

function scheduleStaleNotice() {
    clearStaleTimer();
    staleTimer = window.setTimeout(() => {
        staleNotice.classList.add('is-visible');
        showState('stale');
    }, 60_000);
}

async function refreshQuote() {
    quoteEl.textContent = '';
    quoteEl.removeAttribute('data-error-code');
    clearStaleTimer();
    showState('loading');

    // The user’s Refresh click is the signal to share the fixed instrument context.
    if (typeof window.fdc3 !== 'undefined') {
        try {
            await window.fdc3.broadcast({ type: 'fdc3.instrument', id: { ticker: 'MSFT' } });
        } catch {
            // The quote refresh remains available when interop is unavailable.
        }
    }

    try {
        const connectors = await connect();
        const available = await connectors.list();
        const connector = available.find((item) => item.name === 'HERE Studio Connector' && item.kind === 'rest');
        if (!connector) {
            throw Object.assign(new Error('Quote connector unavailable.'), { code: 'ERROR_STUDIO_CONNECTOR_NOT_FOUND' });
        }

        const response = await connectors.fetch(connector.connectorId, 'quote', { query: { symbol: 'MSFT' } });
        if (!response.ok) {
            let body;
            try {
                body = await response.json();
            } catch {
                body = undefined;
            }
            const nestedError = isRecord(body) && isRecord(body.error) ? body.error : undefined;
            const responseCode = isRecord(body) && typeof body.code === 'string' && body.code.length > 0
                ? body.code
                : nestedError && typeof nestedError.code === 'string' && nestedError.code.length > 0
                    ? nestedError.code
                    : `HTTP_${response.status}`;
            throw Object.assign(new Error('Quote request failed.'), { code: responseCode });
        }

        const quote = sanitizeQuote(await response.json());
        quoteEl.textContent = `${quote.symbol} ${String(quote.price)} ${quote.currency} ${quote.source}`;
        showState('data');
        scheduleStaleNotice();
    } catch (error) {
        const failure = friendlyError(error);
        setFailure(failure.message, failure.code);
    }
}

refreshButton.addEventListener('click', () => {
    void refreshQuote();
});

function handleInstrumentContext(context) {
    /** @type {InstrumentContext} */
    const instrument = isRecord(context) ? context : {};
    const ticker = isRecord(instrument.id) && typeof instrument.id.ticker === 'string'
        ? instrument.id.ticker.trim().toUpperCase()
        : '';
    if (!ticker) return;
    contextNote.textContent = ticker === 'MSFT'
        ? 'Linked instrument: MSFT. Refresh to update the quote.'
        : 'This quote is fixed to MSFT.';
}

function initFdc3() {
    if (typeof window.fdc3 === 'undefined') return;
    try {
        window.fdc3.addContextListener('fdc3.instrument', (context) => {
            try {
                handleInstrumentContext(context);
            } catch {
                // Ignore malformed context; manual refresh remains available.
            }
        });
    } catch {
        // FDC3 is optional in preview and the widget remains usable without it.
    }
}

const themeQuery = window.matchMedia('(prefers-color-scheme: dark)');
themeQuery.addEventListener('change', syncThemePresentation);
const themeObserver = new MutationObserver(syncThemePresentation);
themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

quoteEl.textContent = 'Select Refresh to load a quote.';
showState('empty');
initFdc3();
