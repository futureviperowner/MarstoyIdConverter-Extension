// Listener for messages from the popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'convert') {
      // Query the active tab in the current window
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (tabs[0] && tabs[0].id) {
          // Send a message to the content script in the active tab
          const tabId = tabs[0].id;
          const sendConvertMessage = () => chrome.tabs.sendMessage(tabId, { action: 'convert' }, (response) => {
            if (!chrome.runtime.lastError) {
              sendResponse(response || { status: 'Update complete!' });
              return;
            }

            // Tabs that were already open when the extension was installed or
            // reloaded may not have received the declarative content script.
            chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }, () => {
              if (chrome.runtime.lastError) {
                sendResponse({ status: `Update failed: ${chrome.runtime.lastError.message}` });
                return;
              }
              chrome.tabs.sendMessage(tabId, { action: 'convert' }, (retryResponse) => {
                if (chrome.runtime.lastError) {
                  sendResponse({ status: 'Update failed: Could not contact the page script.' });
                } else {
                  sendResponse(retryResponse || { status: 'Update complete!' });
                }
              });
            });
          });

          sendConvertMessage();
        } else {
          sendResponse({ status: 'Update failed: No active tab found.' });
        }
      });
      // Indicate that the response will be sent asynchronously
      return true;
    }
  });
