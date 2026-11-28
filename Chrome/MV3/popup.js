document.addEventListener('DOMContentLoaded', function () {
    const statusText = document.getElementById('status-text');
    const convertBtn = document.getElementById('convert-btn');
    const settingsBtn = document.getElementById('settings-btn');

    // Function to update the status text
    function updateStatus(message) {
        statusText.textContent = message;
    }

    settingsBtn.addEventListener('click', () => chrome.runtime.openOptionsPage());

    // Handle the Convert button click
    convertBtn.addEventListener('click', function () {
        updateStatus('Updating...');

        // Send a message to the background service worker
        chrome.runtime.sendMessage({ action: 'convert' }, (response) => {
            if (response && response.status) {
                updateStatus(response.status);
            } else {
                updateStatus('Update failed.');
            }
        });
    });
});
