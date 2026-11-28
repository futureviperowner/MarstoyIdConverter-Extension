document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('settings-form');
    const apiKeyInput = document.getElementById('api-key');
    const removeKeyButton = document.getElementById('remove-key');
    const status = document.getElementById('status');

    chrome.storage.local.get('rebrickableApiKey', (result) => {
        if (chrome.runtime.lastError) {
            status.textContent = 'Could not load the saved API key.';
            return;
        }
        apiKeyInput.value = result.rebrickableApiKey || '';
    });

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        const apiKey = apiKeyInput.value.trim();
        if (!apiKey) {
            status.textContent = 'Enter an API key, or use Remove key to clear the saved key.';
            return;
        }

        chrome.storage.local.set({ rebrickableApiKey: apiKey }, () => {
            status.textContent = chrome.runtime.lastError
                ? 'Could not save the API key.'
                : 'API key saved.';
        });
    });

    removeKeyButton.addEventListener('click', () => {
        chrome.storage.local.remove('rebrickableApiKey', () => {
            if (chrome.runtime.lastError) {
                status.textContent = 'Could not remove the API key.';
                return;
            }
            apiKeyInput.value = '';
            status.textContent = 'API key removed.';
        });
    });
});
