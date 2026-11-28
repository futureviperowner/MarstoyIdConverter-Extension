(function () {
    const debugMode = false; // Set to true to enable debug logs
    let missingApiKey = false;

    function getRebrickableApiKey() {
        return new Promise((resolve) => {
            chrome.storage.local.get('rebrickableApiKey', (result) => {
                if (chrome.runtime && chrome.runtime.lastError) {
                    logDebug('Could not read Rebrickable API key from storage:', chrome.runtime.lastError);
                    resolve('');
                    return;
                }
                resolve(String(result.rebrickableApiKey || '').trim());
            });
        });
    }

    // -------------------------
    // Logging
    // -------------------------
    function logDebug(message, data = null) {
        if (debugMode) {
            const timestamp = new Date().toISOString();
            console.log(`[${timestamp}] ${message}`, data || '');
        }
    }

    // -------------------------
    // Cache helpers
    // -------------------------
    function getCacheItem(productId) {
        return new Promise((resolve) => {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                chrome.storage.local.get(productId, (result) => {
                    if (chrome.runtime && chrome.runtime.lastError) {
                        logDebug('Error getting cache item from storage:', chrome.runtime.lastError);
                        resolve(null);
                    } else {
                        resolve(result[productId] || null);
                    }
                });
            } else {
                logDebug('chrome.storage.local is not available');
                resolve(null);
            }
        });
    }

    function setCacheItem(productId, data) {
        return new Promise((resolve) => {
            if (typeof chrome !== 'undefined' && chrome.storage) {
                chrome.storage.local.set({ [productId]: data }, () => {
                    if (chrome.runtime && chrome.runtime.lastError) {
                        logDebug('Error setting cache item in storage:', chrome.runtime.lastError);
                    } else {
                        logDebug(`Cache item for ${productId} successfully updated in chrome.storage.local.`);
                    }
                    resolve();
                });
            } else {
                logDebug('chrome.storage.local is not available');
                resolve();
            }
        });
    }

    function logCacheMetrics() {
        if (!(typeof chrome !== 'undefined' && chrome.storage)) return;
        chrome.storage.local.get(null, (items) => {
            const productKeys = Object.keys(items).filter(key => /^[MN]/i.test(key));
            const itemCount = productKeys.length;
            const cacheSizeInBytes = new Blob([JSON.stringify(items)]).size;
            logDebug(`Cache contains ${itemCount} items, size: ${cacheSizeInBytes} bytes`);

            chrome.storage.local.getBytesInUse(null, (bytesInUse) => {
                logDebug(`Storage currently using ${bytesInUse} bytes`);
            });

            if (debugMode) {
                logDebug(`Cached data: ${JSON.stringify(items)}`);
            }
        });
    }

    // -------------------------
    // Rebrickable fetch
    // -------------------------
    async function fetchRebrickableData(productId) {
        const normalizedProductId = productId.toUpperCase();
        logDebug(`Normalized product ID: ${normalizedProductId}`);

        const cachedData = await getCacheItem(normalizedProductId);
        logCacheMetrics();

        if (cachedData) {
            logDebug(`Cache hit for product ID: ${normalizedProductId}`, cachedData);
            return cachedData;
        } else {
            logDebug(`Cache miss for product ID: ${normalizedProductId}`);
        }

        const apiKey = await getRebrickableApiKey();
        if (!apiKey) {
            missingApiKey = true;
            logDebug('Rebrickable API key is not configured.');
            return null;
        }

        // Reverse everything after the Marstoy prefix. For example,
        // N11091LB becomes BL19011 and M87077 becomes 77078.
        const reversedId = normalizedProductId.slice(1).split('').reverse().join('');
        logDebug(`Reversed ID for Rebrickable lookup: ${reversedId}`);

        // Some Marstoy codes reverse to an external-site alias. Rebrickable's
        // canonical set number for BL19011 is 19011 (19011-1).
        const rebrickableSetNumber = reversedId.replace(/^[A-Z]+(?=\d)/, '');
        logDebug(`Canonical Rebrickable set number: ${rebrickableSetNumber}`);

        const url = `https://rebrickable.com/api/v3/lego/sets/${encodeURIComponent(rebrickableSetNumber)}-1/`;
        logDebug(`Rebrickable API URL: ${url}`);

        const startTime = performance.now();

        try {
            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    'Accept': 'application/json',
                    'Authorization': `key ${apiKey}`
                }
            });

            const endTime = performance.now();
            logDebug(`Network request completed in ${(endTime - startTime).toFixed(2)} ms`);

            if (!response.ok) {
                if (response.status === 429) {
                    logDebug('Rebrickable rate-limited (429). Backing off for this product ID.');
                } else {
                    logDebug(`Failed to fetch data from Rebrickable (${response.status}) for product ID: ${normalizedProductId}`, response.statusText);
                }
            } else {
                const data = await response.json();
                if (data && data.name) {
                    const payload = {
                        name: String(data.name).trim(),
                        imageUrl: data.set_img_url || ''
                    };
                    await setCacheItem(normalizedProductId, payload);
                    return payload;
                }
            }

            // Some Rebrickable set numbers do not resolve through the direct
            // detail URL, even though they are indexed in the sets collection.
            // Search by the transformed number and accept only an exact match.
            const searchUrl = `https://rebrickable.com/api/v3/lego/sets/?search=${encodeURIComponent(rebrickableSetNumber)}`;
            const searchResponse = await fetch(searchUrl, {
                method: 'GET',
                headers: {
                    'Accept': 'application/json',
                    'Authorization': `key ${apiKey}`
                }
            });
            if (!searchResponse.ok) {
                logDebug(`Rebrickable search failed (${searchResponse.status}) for set number: ${reversedId}`);
                return null;
            }

            const searchData = await searchResponse.json();
            const match = (searchData.results || []).find(set =>
                String(set.set_num || '').replace(/-\d+$/, '').toUpperCase() === rebrickableSetNumber
            );
            const data = match;
            if (data && data.name) {
                const productName = String(data.name || '').trim();
                const productImageUrl = data.set_img_url || '';
                logDebug(`Product name found on Rebrickable: ${productName}`);
                logDebug(`Product image URL: ${productImageUrl}`);

                const payload = { name: productName, imageUrl: productImageUrl };
                await setCacheItem(normalizedProductId, payload);
                return payload;
            } else {
                logDebug(`Product name not found in Rebrickable data for product ID: ${normalizedProductId}`);
            }
        } catch (error) {
            logDebug(`Error fetching data from Rebrickable for product ID: ${normalizedProductId}`, error);
        }

        return null;
    }

    // -------------------------
    // DOM helpers
    // -------------------------
    function extractProductId(value) {
        const match = String(value || '').match(/\b([MN]\d+[A-Z]*)\b/i);
        return match ? match[1].toUpperCase() : null;
    }

    function extractProductIdFromUrl(url) {
        try {
            const path = new URL(url, location.href).pathname;
            const slug = path.match(/\/products\/(?:moc-)?([^/]+)/i);
            return slug ? extractProductId(slug[1]) : null;
        } catch (error) {
            logDebug('Could not parse product URL:', error);
            return null;
        }
    }

    function findProductImageElementFromTitle(titleEl) {
        const card = findProductCard(titleEl);
        if (!card) return null;

        // Shopify's current theme uses a <theme-product-card> custom element
        // with the image in a separate product link from the title.
        let img = card.querySelector('.block-product-image__layer-image-wrapper img');
        if (img) return img;

        // Fallbacks across variants
        img = card.querySelector('a.card__media img')
            || card.querySelector('img.collection-hero__image')
            || card.querySelector('.card__inner img')
            || card.querySelector('img');
        return img || null;
    }

    function findProductCard(node) {
        return node.closest('.product-card-wrapper, li.product-block, theme-product-card, product-item, li.grid__item')
            || node.closest('li');
    }

    function replaceProductImage(image, imageUrl, productName) {
        if (!image || !imageUrl) return false;

        // Shopify themes commonly wrap the image in <picture> and retain a
        // placeholder in source/srcset or lazy-load data attributes. Remove
        // those competing URLs so the browser cannot keep selecting the MOC
        // placeholder after the img element is updated.
        const picture = image.closest('picture');
        if (picture) picture.querySelectorAll('source').forEach(source => source.remove());

        for (const attribute of ['srcset', 'sizes', 'data-src', 'data-srcset', 'data-original', 'data-lazy-src']) {
            image.removeAttribute(attribute);
        }

        image.loading = 'eager';
        image.decoding = 'async';
        image.alt = productName;
        image.src = imageUrl;
        return true;
    }

    function markAsProcessed(node) {
        const card = findProductCard(node) || node;
        if (card) card.dataset.mstProcessed = '1';
    }
    function isProcessed(node) {
        const card = findProductCard(node) || node;
        return !!(card && card.dataset.mstProcessed === '1');
    }

    // -------------------------
    // Update title + image
    // -------------------------
    async function updateProductTitleAndImage(productTitleElement, productId) {
        logDebug(`Updating product with ID: ${productId}`);

        const rebrickableData = await fetchRebrickableData(productId);
        const invalidKeywords = ["Plates", "Beams", "Bricks", "Miscellaneous"];

        if (rebrickableData && !invalidKeywords.some(keyword => rebrickableData.name.includes(keyword))) {
            // Normalize whitespace in case the theme injects odd spacing
            productTitleElement.textContent = rebrickableData.name.replace(/\s+/g, ' ').trim();
            logDebug(`Updated product title to: ${rebrickableData.name}`);

            const productImageElement =
                findProductImageElementFromTitle(productTitleElement) ||
                (productTitleElement.closest('.p-cursor-pointer') && productTitleElement.closest('.p-cursor-pointer').querySelector('img')); // wishlist fallback

            if (replaceProductImage(productImageElement, rebrickableData.imageUrl, rebrickableData.name)) {
                logDebug(`Updated product image to: ${rebrickableData.imageUrl}`);
            } else {
                logDebug('Product image element not found or no image URL provided.');
            }
            return true;
        } else {
            logDebug('No matching title found on Rebrickable or title seems incorrect.');
            return false;
        }
    }

    // -------------------------
    // Page processors
    // -------------------------
    async function processProductPage() {
        logDebug('Processing product page...');
        const productTitleElement = document.querySelector(
            'h1.product__title, h1.product-title, h1.product-info__header_title.dj_skin_product_title'
        );
        if (!productTitleElement) {
            logDebug('Product title element not found on product page.');
            return { found: 0, updated: 0 };
        }
        if (isProcessed(productTitleElement)) return { found: 0, updated: 0 };

        // Prefer the visible Marstoy code; some product slugs contain an
        // inconsistent code (for example, N79957 vs. n179957 in the URL).
        const productId = extractProductId(productTitleElement.textContent)
            || extractProductId(document.body.innerText)
            || extractProductIdFromUrl(location.href);

        if (productId) {
            logDebug(`Product ID found: ${productId}`);
            const updated = await updateProductTitleAndImage(productTitleElement, productId);
            if (updated) markAsProcessed(productTitleElement);
            return { found: 1, updated: updated ? 1 : 0 };
        } else {
            logDebug('Product ID not found on product page.');
            return { found: 0, updated: 0 };
        }
    }

    async function processProductListingPage() {
        logDebug('Processing product listing page...');
        // Support Shopify themes with explicit title elements and simpler themes
        // where the product title is the product link itself.
        let nodes = Array.from(document.querySelectorAll(
            'h3.product__title, .product-card-wrapper a.full-unstyled-link .visually-hidden'
        ));
        if (!nodes.length) {
            // Some themes, including Marstoy's current theme, use separate
            // product links for the image and title. Only treat a text-bearing
            // link without an image as the title target; otherwise the image
            // link can be updated while the visible title remains unchanged.
            nodes = Array.from(document.querySelectorAll('a[href*="/products/"]'))
                .filter(link => !link.querySelector('img') && link.textContent.trim())
                .filter(link => /\bMOC\b/i.test(link.textContent)
                    || extractProductId(link.textContent)
                    || extractProductIdFromUrl(link.href));
        }

        const tasks = [];
        nodes.forEach((titleEl, index) => {
            if (isProcessed(titleEl)) return;

            // Find the nearest product card and its product link
            const card = findProductCard(titleEl);
            const link = titleEl.closest('a[href*="/products/"]')
                || (card && card.querySelector('a.full-unstyled-link, a.card__media, a[href*="/products/"]'));

            // Visible product text takes precedence over the URL slug.
            const productId = extractProductId(titleEl.textContent)
                || (link && extractProductIdFromUrl(link.href));

            if (productId) {
                logDebug(`Product ID found for element ${index}: ${productId}`);
                tasks.push(updateProductTitleAndImage(titleEl, productId)
                    .then(updated => {
                        if (updated) markAsProcessed(titleEl);
                        return updated;
                    }));
            } else {
                logDebug(`No product ID found for element ${index}.`);
            }
        });
        const results = await Promise.all(tasks);
        return { found: tasks.length, updated: results.filter(Boolean).length };
    }

    async function processWishlistPage() {
        logDebug('Processing wishlist page...');
        const productTitleElements = document.querySelectorAll('p.p-text-wish_desc');

        const tasks = [];
        productTitleElements.forEach((element, index) => {
            if (isProcessed(element)) return;

            const productId = extractProductId(element.textContent);

            if (productId) {
                logDebug(`Product ID found for wishlist item ${index}: ${productId}`);
                tasks.push(updateProductTitleAndImage(element, productId)
                    .then(updated => {
                        if (updated) markAsProcessed(element);
                        return updated;
                    }));
            } else {
                logDebug(`No product ID found for wishlist item ${index}.`);
                // element.textContent += ' (No ID found)'; // optional debug
            }
        });
        const results = await Promise.all(tasks);
        return { found: tasks.length, updated: results.filter(Boolean).length };
    }

    // -------------------------
    // Page detection
    // -------------------------
    async function determineAndProcessPage() {
        if (document.querySelector('h1.product__title, h1.product-title, h1.product-info__header_title.dj_skin_product_title')) {
            return processProductPage();
        } else if (document.querySelector('p.p-text-wish_desc')) {
            return processWishlistPage();
        } else {
            return processProductListingPage();
        }
    }

    // -------------------------
    // MutationObserver for dynamic content
    // -------------------------
    let listingDebounce;
    function debounce(fn, ms) {
        return (...args) => {
            clearTimeout(listingDebounce);
            listingDebounce = setTimeout(() => fn(...args), ms);
        };
    }

    function observeDom() {
        const rerun = debounce(() => {
            if (document.querySelector('li.product-block, .product-card-wrapper, theme-product-card, h3.product__title')) {
                logDebug('DOM changed: re-processing listing page');
                processProductListingPage();
            }
        }, 300);

        const obs = new MutationObserver(rerun);
        obs.observe(document.body, { childList: true, subtree: true });
    }

    // -------------------------
    // Runtime message listener
    // -------------------------
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
            if (request && request.action === 'convert') {
                logDebug('Manual conversion triggered.');
                missingApiKey = false;
                determineAndProcessPage().then(({ found, updated }) => {
                    const status = found === 0
                        ? 'No supported Marstoy set IDs found on this page.'
                        : missingApiKey
                            ? 'Add your Rebrickable API key in the extension options.'
                        : updated > 0
                            ? `Updated ${updated} of ${found} products.`
                            : `Found ${found} product(s), but none could be matched on Rebrickable.`;
                    missingApiKey = false;
                    sendResponse && sendResponse({ status });
                }).catch(error => {
                    logDebug('Conversion failed:', error);
                    sendResponse && sendResponse({ status: 'Update failed while processing products.' });
                });
                return true;
            }
        });
    }

    // -------------------------
    // Kickoff
    // -------------------------
    determineAndProcessPage(); // initial pass
    observeDom();              // keep up with lazy-loaded / dynamically injected cards
})();
