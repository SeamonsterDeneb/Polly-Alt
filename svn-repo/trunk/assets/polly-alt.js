/**
 * Polly Alt AI - Logic v1.6.0
**/
(function () {

    const config = typeof pollyConfig !== 'undefined' ? pollyConfig : null;
    if (!config) {
        console.error('🦜 POLLY ALT: pollyConfig missing. Is the plugin configured?');
        return;
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    /**
     * Strip WordPress thumbnail size suffixes to get the original upload URL.
     * e.g. image-300x200.jpg → image.jpg
     */
    function getHighResUrl(url) {
        if (!url) return '';
        return url.replace(/-\d+x\d+(?=\.(jpg|jpeg|png|gif|webp))/i, '');
    }

    function escapeHtml(str) {
        return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
    }

    function truncateForDisplay(text, max = 160) {
        if (text.length <= max) return text;
        return text.slice(0, max).trim() + '…';
    }

    function buildPageContextItem(label, text) {
        const truncated = truncateForDisplay(text);
        const needsToggle = truncated !== text;

        const item = document.createElement('div');
        item.className = 'polly-page-context-item';

        const strong = document.createElement('strong');
        strong.textContent = label + ': ';
        item.appendChild(strong);

        const renderFormattedContext = (str) =>
            `"${escapeHtml(str).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}"`;

        const textSpan = document.createElement('span');
        textSpan.className = 'polly-context-text';
        textSpan.innerHTML = renderFormattedContext(truncated);
        item.appendChild(textSpan);

        if (needsToggle) {
            item.appendChild(document.createTextNode(' '));
            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'polly-context-toggle';
            toggleBtn.textContent = 'Show more';
            toggleBtn.dataset.expanded = 'false';
            toggleBtn.onclick = (e) => {
                e.preventDefault();
                const expanded = toggleBtn.dataset.expanded === 'true';
                textSpan.innerHTML = renderFormattedContext(expanded ? truncated : text);
                toggleBtn.textContent = expanded ? 'Show more' : 'Show less';
                toggleBtn.dataset.expanded = expanded ? 'false' : 'true';
            };
            item.appendChild(toggleBtn);
        }

        return item;
    }

    function buildPageContextBox(pageContext, phase = 'setup') {
        if (!pageContext) return null;
        const hasParagraphs = pageContext.paragraphsBefore || pageContext.paragraphsAfter;
        if (!hasParagraphs && !pageContext.isFunctional) return null;

        const box = document.createElement('div');
        box.className = 'polly-page-context';

        if (pageContext.isFunctional) {
            const funcNotice = document.createElement('div');
            funcNotice.className = 'polly-functional-context-notice';
            const roleLabel = pageContext.functionalRole === 'button' ? 'Action Button' : 'Link Destination';
            const destLabel = pageContext.destinationTitle 
                ? `${pageContext.destinationTitle} (${pageContext.destination})` 
                : (pageContext.destination || 'Interactive Target');
            let verbPhrase = 'Polly will come up with';
            if (phase === 'generating') {
                verbPhrase = 'Polly is coming up with';
            } else if (phase === 'presented') {
                verbPhrase = 'Polly came up with';
            }

            funcNotice.innerHTML = `
                <div class="polly-functional-badge">🔗 ${roleLabel}</div>
                <div class="polly-functional-text">This image functions as a ${escapeHtml(pageContext.functionalRole || 'link')}. ${verbPhrase} concise alt text for <strong>${escapeHtml(destLabel)}</strong> without filler words like &ldquo;link&rdquo; or &ldquo;go to&rdquo;.</div>
            `;
            box.appendChild(funcNotice);
        }

        if (hasParagraphs) {
            const label = document.createElement('div');
            label.className = 'polly-page-context-label';
            label.textContent = '🦜 Page context:';
            box.appendChild(label);

            if (pageContext.paragraphsBefore) box.appendChild(buildPageContextItem('Before', pageContext.paragraphsBefore));
            if (pageContext.paragraphsAfter) box.appendChild(buildPageContextItem('After', pageContext.paragraphsAfter));
        }

        return box;
    }

    function renderPageContext(pageContext, anchorEl, position = 'afterend', phase = 'setup') {
        const existing = anchorEl.parentNode?.querySelector('.polly-page-context');
        if (existing) existing.remove();

        const box = buildPageContextBox(pageContext, phase);
        if (box) anchorEl.insertAdjacentElement(position, box);
    }
    /**
     * Detect MIME type from a URL's file extension.
     * Falls back to image/jpeg for unknown types.
     */
    function mimeTypeFromUrl(url) {
        const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase();
        const map = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
        return map[ext] || 'image/jpeg';
    }

    /**
     * Fetch an image and return its base64-encoded data (compressed to max 1024px).
     */
    async function getBase64(url, maxDim = 1024) {
        const resp = await fetch(url);
        if (!resp.ok) throw new Error(`Could not fetch image (HTTP ${resp.status})`);
        const blob = await resp.blob();

        return new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'Anonymous';
            img.onload = () => {
                let width = img.width;
                let height = img.height;

                if (width > maxDim || height > maxDim) {
                    if (width > height) {
                        height = Math.round((height * maxDim) / width);
                        width = maxDim;
                    } else {
                        width = Math.round((width * maxDim) / height);
                        height = maxDim;
                    }
                }

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);

                const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                const base64Data = dataUrl.split(',')[1];
                resolve(base64Data);
            };
            img.onerror = () => reject(new Error('Image element decoding failed'));
            img.src = URL.createObjectURL(blob);
        });
    }

    // -------------------------------------------------------------------------
    // Character counter & button label
    // -------------------------------------------------------------------------

    function updateCharCounter(field) {
        if (!field) return;
        let counter = document.querySelector(`.polly-char-counter[data-for="${field.id}"]`);
        if (!counter) {
            const ancestor = field.closest(
                '.polly-list-field-container, .polly-btn-wrapper, .media-sidebar, ' +
                '.attachment-details, .setting, .media-item, .media-frame-side, .components-base-control'
            );
            counter = ancestor ? ancestor.querySelector('.polly-char-counter') : null;
        }
        if (!counter) return;
        
        const len = (field.value || '').length;
        counter.textContent = `${len} characters`;
        
        const isOver = len > 125;
        counter.classList.toggle('over-limit', isOver);

        // Standardized structural root tracker
        const rootContainer = counter.closest('.polly-field-header, .polly-list-field-container, .setting') || 
                              (field.classList.contains('components-textarea-control__input') ? field.parentNode : null);
        if (!rootContainer) return;

        let inlineFitBtn = rootContainer.querySelector('.polly-inline-fit-btn');
        
        if (isOver && !inlineFitBtn && !field.disabled) {
            inlineFitBtn = document.createElement('button');
            inlineFitBtn.type = 'button';
            inlineFitBtn.textContent = 'Make it Fit';
            
            // Check explicitly if we are working inside Gutenberg's native text component
            if (field.classList.contains('components-textarea-control__input') || field.id.includes('gutenberg')) {
                inlineFitBtn.className = 'polly-inline-fit-btn button button-secondary button-small';
                inlineFitBtn.style.cssText = 'display: inline-block; margin-left: 8px; height: 24px; line-height: 22px; padding: 0 8px; vertical-align: middle;';
                
                // Climb to find the exact same label row element
                const baseControl = field.closest('.components-base-control');
                const labelTarget = baseControl ? (baseControl.querySelector('.components-base-control__label-container') || baseControl.querySelector('.components-base-control__label')) : null;
                if (labelTarget) {
                    labelTarget.appendChild(inlineFitBtn);
                } else {
                    counter.after(inlineFitBtn);
                }
            } else {
                // Classic Media Library and Elementor panel fallback layout alignment
                inlineFitBtn.className = 'polly-inline-fit-btn polly-inline-compact';
                counter.insertAdjacentElement('afterend', inlineFitBtn);
            }
            
            inlineFitBtn.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                triggerInlineFit(field, inlineFitBtn, counter);
            };
        } else if (!isOver && inlineFitBtn) {
            inlineFitBtn.remove();
        }
    }

    async function triggerInlineFit(field, btn, counter) {
        const originalLabel = btn.textContent;
        btn.textContent = 'Fitting…';
        btn.disabled = true;

        const oldText = field.value; // Capture the uncompressed version securely

        const fitPrompt = 
            `You are an accessibility expert. Compress the following alternative text so it fits perfectly under a strict 125-character budget. ` +
            `It must remain descriptive, active-voice, and retain the primary visual focus. ` +
            `Return ONLY the refined alt text string under 125 characters, with no extra commentary or markdown code blocks.\n\n` +
            `Text to compress: "${oldText}"`;

        const fitPayload = JSON.stringify({
            contents: [{ parts: [{ text: fitPrompt }] }]
        });

        const fitForm = new FormData();
        fitForm.append('action', 'polly_gemini_proxy');
        fitForm.append('nonce', config.nonce);
        fitForm.append('model', config.model);
        fitForm.append('payload', fitPayload);

        try {
            const proxyData = await geminiRequest(fitForm);
            const data = proxyData.data;
            if (!data.candidates?.[0]?.content?.parts?.[0]?.text) {
                throw new Error('Unexpected response shape from Gemini API.');
            }
            
            let refinedText = data.candidates[0].content.parts[0].text.trim();
            refinedText = refinedText.replace(/^["']|["']$/g, '').trim();

            // 1. Update the primary field value safely with the clean version
            field.value = refinedText;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            
            const id = resolveAttachmentId(field);
            if (id) {
                saveAltText(id, refinedText);
            }

            // 2. Clear out the loading button
            btn.remove();
            updateCharCounter(field);
            updateButtonLabel(field);

            // Smart journey tracking: shift focus to wizard button if active, otherwise fallback naturally
            const wizardNextBtn = document.querySelector('.polly-wizard-step-indicator button');
            if (wizardNextBtn) {
                wizardNextBtn.focus();
            }

            // 3. Inject the Side-by-Side Revision Assistant box directly below the control layout
            renderRevisionAssistant(field, oldText, refinedText);

        } catch (err) {
            alert('Your text got caught in a squall! Polly Error: ' + err.message);
            btn.textContent = originalLabel;
            btn.disabled = false;
        }
    }

    function renderRevisionAssistant(field, oldText, newText) {
        const parentContainer = field.closest('.polly-list-field-container, .components-base-control, .setting, .media-sidebar');
        if (!parentContainer) return;
        
        parentContainer.querySelector('.polly-revision-assistant')?.remove();

        const assistant = document.createElement('div');
        assistant.className = 'polly-revision-assistant';
        
        assistant.innerHTML = `
            <div class="polly-revision-title-row">
                <span>🦜 Polly Revision Assistant</span>
                <button type="button" class="polly-dismiss-assistant">&times;</button>
            </div>
            <div class="polly-revision-split-grid">
                <div class="polly-revision-card-old">
                    <div class="polly-revision-card-tag">Old Draft (${oldText.length} ch)</div>
                    <div class="polly-old-text-src">${escapeHtml(oldText)}</div>
                    <button type="button" class="polly-copy-old-btn button button-small">Copy Old</button>
                </div>
                <div class="polly-revision-card-new">
                    <div class="polly-revision-card-tag">New Fit (${newText.length} ch)</div>
                    <div class="polly-new-text-src">${escapeHtml(newText)}</div>
                    <button type="button" class="polly-revert-btn button button-small">Revert to Old</button>
                </div>
            </div>
            <p class="polly-revision-assistant-footer">Use the snippet targets above to copy visual items from your previous draft back into your active description field if needed.</p>
        `;

        

        // Wire up interactions inside the block workspace
        assistant.querySelector('.polly-dismiss-assistant').onclick = () => assistant.remove();

        // Copy Old text straight to clipboard for quick picking
        assistant.querySelector('.polly-copy-old-btn').onclick = (e) => {
            e.preventDefault();
            navigator.clipboard.writeText(oldText).then(() => {
                const copyBtn = assistant.querySelector('.polly-copy-old-btn');
                const origLabel = copyBtn.textContent;
                copyBtn.textContent = 'Copied!';
                setTimeout(() => { copyBtn.textContent = origLabel; }, 1500);
            });
        };

        // Full restoration fallback
        assistant.querySelector('.polly-revert-btn').onclick = (e) => {
            e.preventDefault();
            field.value = oldText;
            field.dispatchEvent(new Event('input', { bubbles: true }));
            
            const id = resolveAttachmentId(field);
            if (id) {
                saveAltText(id, oldText);
            }
            assistant.remove();
        };

        // Inject the block cleanly at the bottom of the element control workspace
        actionRow = field.closest('.polly-list-field-container, .components-base-control, .setting, .media-sidebar').querySelector('.polly-action-row') || field.nextSibling;
        if (actionRow && actionRow.parentNode) {
            actionRow.parentNode.insertBefore(assistant, actionRow.nextSibling);
        } else {
            field.after(assistant);
        }
    }

    function updateButtonLabel(field) {
        const btn = document.querySelector(`.polly-gen-btn[data-for="${field.id}"]`);
        if (btn) btn.textContent = field.value.trim() ? 'Preview and Refine' : 'Preview and Generate';
    }

    // -------------------------------------------------------------------------
    // Focus trapping
    // -------------------------------------------------------------------------

    /**
     * Trap keyboard focus inside a modal element.
     * Dispatches a 'polly-close' event on Escape so each modal's own
     * cleanup function can handle teardown and focus restore.
     */
    function trapFocus(modal) {
        modal.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                modal.dispatchEvent(new Event('polly-close'));
                return;
            }
            if (e.key !== 'Tab') return;

            const focusable = modal.querySelectorAll(
                'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"]), .polly-modal-image-container'
            );
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (!first || !last) return;

            if (e.shiftKey) {
                if (document.activeElement === first) {
                    e.preventDefault();
                    last.focus();
                }
            } else {
                if (document.activeElement === last) {
                    e.preventDefault();
                    first.focus();
                }
            }
        });
    }

    // -------------------------------------------------------------------------
    // Compliance guard — upload/media screens only
    // -------------------------------------------------------------------------

    function isUploadScreen() {
        return typeof pagenow !== 'undefined' && (pagenow === 'upload' || pagenow === 'media');
    }

        function isElementorEditor() {
        return document.body.classList.contains('elementor-editor-active');
    }

    // Unwraps Elementor 4's Atomic prop-type envelopes, e.g.
    // { $$type: 'image', value: { src: { $$type: 'image-src', value: { id: { $$type: 'image-attachment-id', value: 162 } } } } }
    function unwrapAtomicValue(node, key) {
        if (!node || typeof node !== 'object') return null;
        if (key in node && node[key] !== undefined) {
            const v = node[key];
            if (v && typeof v === 'object' && 'value' in v) return unwrapAtomicValue(v, 'value');
            return v;
        }
        if ('value' in node) return unwrapAtomicValue(node.value, key);
        return null;
    }

    function resolveElementorAttachmentId(imageSetting) {
        if (!imageSetting) return null;
        if (typeof imageSetting !== 'object') return imageSetting;
        if (imageSetting.id || imageSetting.attachment_id) return imageSetting.id || imageSetting.attachment_id;
        const src = imageSetting.value?.src;
        const id = src?.value?.id;
        if (id && typeof id === 'object' && 'value' in id) return id.value;
        return unwrapAtomicValue(imageSetting, 'id');
    }

    function isEditScreen() {
        if (isElementorEditor()) return true;
        if (document.body.classList.contains('block-editor-page')) return true;
        if (typeof pagenow === 'undefined') return true;
        const nonEditScreens = ['upload', 'media', 'options-general', 'plugins', 'themes', 'users'];
        return !nonEditScreens.includes(pagenow);
    }
    // Stop uploading new files if alt text not given to previously uploaded ones, unless explicitly state they want to
    let uploadGuardSuppressed = false;
    let insertGuardSuppressed = false;
    let suppressBlockLeaveCheck = false;
    function syncUploadGuard() {
        if (uploadGuardSuppressed) return;
        const uploadBtn = document.querySelector(
            '.plupload-upload-uic, #plupload-browse-button'
        );
        if (!uploadBtn) return;
        const missing = document.querySelectorAll('.missing-alt');
        uploadBtn.classList.toggle('polly-upload-guarded', missing.length > 0);
    }

    /**
     * Find all Polly-managed alt fields that are empty and not marked decorative.
     * Uses only specific selectors — no [name*="alt"] wildcard.
     */
    function checkCompliance() {
        if (!isUploadScreen()) return [];

        const missing = [];
        const items = document.querySelectorAll(
            '.media-item:not(:has(.media-item)), ' +
            '.polly-list-field-container:not(.media-item *):not(.attachment-details *), ' +
            '.attachment-details:not(.media-item *), ' +
            '.setting[data-setting="alt"]'
        );

        items.forEach(item => {
            const textarea = item.querySelector(
                '.polly-custom-textarea, .polly-list-alt-field, ' +
                'textarea[data-setting="alt"], #attachment-details-alt-text'
            );
            const decoCheck = item.querySelector('.polly-decorative-check');

            if (textarea && textarea.dataset.pollyInstanceSaved === 'true') {
                textarea.classList.remove('missing-alt');
            } else if (textarea && !textarea.value.trim() && (!decoCheck || !decoCheck.checked)) {
                missing.push(textarea);
                textarea.classList.add('missing-alt');
            } else if (textarea) {
                textarea.classList.remove('missing-alt');
            }
        });

        syncUploadGuard();
        return missing;
    }


    // Single custom modal on admin link clicks — no beforeunload browser dialog.
    document.addEventListener('click', (e) => {
        if (!isUploadScreen()) return;
        const link = e.target.closest('#adminmenu a, #wpadminbar a, .pagination-links a');
        if (!link) return;
        const missing = checkCompliance();
        if (missing.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            
            // Find the generate button explicitly tied to the first missing element
            const firstMissingBtn = missing[0]?.closest('.polly-list-field-container, .media-item, .setting')
                ?.querySelector('.polly-gen-btn');
                
            showEnforcementModal(link.href, missing.length, 'Leave anyway', firstMissingBtn);
        }
    }, true);

    // Intercept the plupload "Add Files" button on media-new.php.
    document.addEventListener('click', (e) => {
        if (typeof pagenow === 'undefined' || pagenow !== 'media') return;
        const uploadBtn = e.target.closest('.plupload-upload-uic, #plupload-browse-button, .moxie-shim');
        if (!uploadBtn) return;
        if (!uploadBtn.classList.contains('polly-upload-guarded')) return;
        e.preventDefault();
        e.stopPropagation();
        const missing = checkCompliance();
        if (missing.length === 0) {
            uploadBtn.classList.remove('polly-upload-guarded');
            return;
        }
        const firstBtn = missing[0]?.closest('.polly-list-field-container, .media-item')
            ?.querySelector('.polly-gen-btn');
        showEnforcementModal(null, missing.length, 'Upload anyway', firstBtn);
    }, true);

    function showEnforcementModal(targetUrl, missingCount, leaveLabel = 'Leave anyway', focusTarget = null, customMessage = null, onStay = null) {
            if (document.getElementById('polly-enforcement-overlay')) return;

        const noun = missingCount === 1 ? 'image is' : 'images are';
        const squawks = ['Just a moment, Captain!', 'Blimey!', 'Blargh!', 'Hold fast, Captain!'];
        const randomSquawk = squawks[Math.floor(Math.random() * squawks.length)];

        const overlay = document.createElement('div');
        overlay.id = 'polly-enforcement-overlay';
        overlay.className = 'polly-alt-modal-overlay';

        const modal = document.createElement('div');
        modal.id = 'polly-enforcement-modal';
        modal.className = 'polly-modal-alert';
        modal.setAttribute('role', 'alertdialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'polly-alert-heading');
        modal.innerHTML = `
            <div class="polly-modal-header">
                <h3 id="polly-alert-heading">🦜 ${randomSquawk}</h3>
            </div>
            <div class="polly-modal-body">
                <p class="polly-enforcement-alert-text">
                    ${customMessage
                        ? customMessage
                        : `<strong>${missingCount} ${noun} missing alt text</strong> on this page.
                           Blind and low-vision visitors won't know what those images show.
                           It only takes a moment — Polly can help!`
                    }
                </p>
                <div class="polly-modal-btn-row">
                    <button id="polly-stay-btn" class="button button-primary">
                        ✏️ Let's add some alt or Preview and Generate!
                    </button>
                    <button id="polly-leave-btn" class="button">
                        ${leaveLabel}
                    </button>
                </div>
            </div>
        `;

        const trigger = document.activeElement;

        const cleanup = () => {
            overlay.remove();
            modal.remove();
            if (trigger) trigger.focus();
        };

        modal.addEventListener('polly-close', () => {
            cleanup();
            const target = focusTarget || document.querySelector('.polly-gen-btn');
            if (target) {
                target.focus();
                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        });
        document.body.appendChild(overlay);
        document.body.appendChild(modal);

        document.getElementById('polly-stay-btn').onclick = () => {
            cleanup();
            if (onStay) {
                onStay();
            } else {
                const target = focusTarget || document.querySelector('.polly-gen-btn');
                if (target) {
                    target.focus();
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }
        };
        document.getElementById('polly-leave-btn').onclick = () => {
            if (targetUrl) {
                window.location.href = targetUrl;
            } else {
                cleanup();
                // Re-click whichever action button triggered this
                const insertBtn = document.querySelector(
                    '.media-modal .media-button-select, ' +
                    '.media-modal .media-button-insert'
                );
                if (insertBtn) {
                    insertGuardSuppressed = true;
                    cleanup();
                    insertBtn.click();
                    setTimeout(() => { insertGuardSuppressed = false; }, 1000);
                } else {
                    // Fallback: upload screen suppress
                    uploadGuardSuppressed = true;
                    document.querySelectorAll('.polly-upload-guarded, #plupload-browse-button, .plupload-upload-uic')
                        .forEach(el => el.classList.remove('polly-upload-guarded'));
                    const uploadBtn = document.querySelector('#plupload-browse-button, .plupload-upload-uic');
                    if (uploadBtn) { uploadBtn.focus(); uploadBtn.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
                    setTimeout(() => { uploadGuardSuppressed = false; }, 1000);
                }
            }
        };

        modal.setAttribute('tabindex', '-1');
        modal.focus();
        
        // Use a clean paint frame delay to override Gutenberg's native block selection focus engine
        requestAnimationFrame(() => {
            const stayBtn = document.getElementById('polly-stay-btn');
            if (stayBtn) {
                stayBtn.focus({ focusVisible: true });
            }
            trapFocus(modal);
        });
    }
    // -------------------------------------------------------------------------
    // Drag and drop completion notification
    // -------------------------------------------------------------------------

    function initDropNotification() {
        if (typeof pagenow === 'undefined' || pagenow !== 'media') return;

        let knownRows = new Set();

        // Seed with any rows already on the page.
        document.querySelectorAll('.media-item').forEach(row => {
            if (row.querySelector('.edit-attachment')) knownRows.add(row);
        });

        const dropObserver = new MutationObserver(() => {
            const currentRows = new Set();
            document.querySelectorAll('.media-item').forEach(row => {
                if (row.querySelector('.edit-attachment')) currentRows.add(row);
            });

            const newRows = [...currentRows].filter(r => !knownRows.has(r));
            if (newRows.length === 0) return;

            // Update known rows.
            knownRows = currentRows;

            // Count how many existing rows are missing alt text.
            const existingMissing = checkCompliance().length;
            const newCount = newRows.length;
            const totalMissing = existingMissing;

            // Wait for injectUploaderFields to have run on the new rows.
            setTimeout(() => {
            // Ensure fields are injected for all new rows before we prompt
            injectUploaderFields();
            initPolly();

            const firstNewBtn = newRows[0]
                ?.querySelector('.polly-gen-btn');

                const message = totalMissing > newCount
                    ? `You already had ${totalMissing - newCount} image${totalMissing - newCount !== 1 ? 's' : ''} needing alt text, and you've just added ${newCount} more. Want Polly to help?`
                    : `You've just uploaded ${newCount} new image${newCount !== 1 ? 's' : ''}. Want Polly to help add alt text?`;

                showDropNotification(message, firstNewBtn);
            }, 1000);
        });

        dropObserver.observe(document.body, { childList: true, subtree: true });
    }

    function showDropNotification(message, firstBtn) {
        // Don't stack on top of another modal.
        if (document.getElementById('polly-enforcement-overlay') ||
            document.getElementById('polly-drop-notification')) return;

        const notification = document.createElement('div');
        notification.id = 'polly-drop-notification';
        notification.setAttribute('role', 'alertdialog');
        notification.setAttribute('aria-modal', 'true');
        notification.setAttribute('aria-labelledby', 'polly-drop-heading');
        notification.innerHTML = `
            <div class="polly-modal-header">
                <h3 id="polly-drop-heading">🦜 Squawk! Alt text needed!</h3>
            </div>
            <div class="polly-modal-body">
                <p style="font-size:15px; line-height:1.6;">${message}</p>
                <div class="polly-modal-btn-row" style="display:flex; gap:10px; margin-top:20px;">
                    <button id="polly-drop-yes" class="button button-primary" style="flex:1; height:50px; font-size:14px; font-weight:600;">
                        ✏️ Yes, let's do it!
                    </button>
                    <button id="polly-drop-no" class="button" style="flex:1; height:50px; font-size:14px; color:#666;">
                        Not right now
                    </button>
                </div>
            </div>
        `;

        document.body.appendChild(notification);

        const cleanup = () => notification.remove();

        notification.addEventListener('polly-close', cleanup);

        document.getElementById('polly-drop-yes').onclick = () => {
            cleanup();
            const target = firstBtn || document.querySelector('.polly-gen-btn');
            if (target) {
                target.focus();
                target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        };

        document.getElementById('polly-drop-no').onclick = cleanup;

        notification.setAttribute('tabindex', '-1');
        notification.focus();
        document.getElementById('polly-drop-yes').focus();
        trapFocus(notification);
    }

    initDropNotification();
    function syncClassicEditorAlt(field, altText, attachmentId = null) {
        if (!field) return;

        // Notify Backbone's wp.media.view.ImageDetails (which listens to 'change', not 'input')
        field.dispatchEvent(new Event('change', { bubbles: true }));

        const activeEd = window.tinymce?.activeEditor || window.tinymce?.EditorManager?.activeEditor;
        const selectedNode = activeEd?.selection?.getNode?.();
        if (!selectedNode) return;

        const imgEl = selectedNode.tagName === 'IMG' ? selectedNode : selectedNode.querySelector?.('img');
        if (!imgEl) return;

        const id = attachmentId || resolveAttachmentId(field);
        const matchesId = !id || (imgEl.className || '').includes(`wp-image-${id}`);

        if (matchesId) {
            activeEd.dom.setAttrib(imgEl, 'alt', altText);
            activeEd.nodeChanged();
            activeEd.setDirty(true);
        }
    }

    // -------------------------------------------------------------------------
    // AJAX save
    // -------------------------------------------------------------------------

    async function saveAltText(id, text, isDecorative = false, onlyIfEmpty = false) {
        if (!id) return;
        const formData = new FormData();
        formData.append('action', 'polly_save_alt');
        formData.append('attachment_id', id);
        formData.append('alt_text', text);
        formData.append('is_decorative', isDecorative ? 1 : 0);
        formData.append('remove_title', config.removeTitle ? 1 : 0);
        formData.append('only_if_empty', onlyIfEmpty ? 1 : 0);
        formData.append('nonce', config.nonce);

        try {
            const resp = await fetch(config.ajaxUrl, { method: 'POST', body: formData });
            const data = await resp.json();
            if (!data.success) console.warn('🦜 POLLY ALT: Save failed.', data);
        } catch (err) {
            console.warn('🦜 POLLY ALT: Network error during save.', err);
        }

        // Keep Backbone's in-memory model in sync so Gutenberg
        // picks up the alt text and custom attributes when inserting.
        if (window.wp?.media?.attachment) {
            const attachment = wp.media.attachment(id);
            if (attachment.get('id')) {
                attachment.set('alt', text);
                attachment.set('is_decorative', isDecorative);
            }
        }
    }

    // -------------------------------------------------------------------------
    // Attachment ID resolution
    // -------------------------------------------------------------------------

    /**
     * Resolve the attachment ID from the DOM context around a field.
     * Called lazily just before the ID is needed, so Backbone/plupload
     * has had time to finish rendering.
     */
    function resolveAttachmentId(field) {
        if (field.dataset.pollyAttachmentId) return field.dataset.pollyAttachmentId;

        const context = field.closest(
            '.media-sidebar, .attachment-details, .media-frame-side, .media-modal, ' +
            '.media-item, tr, .polly-list-field-container'
        ) || field.closest('.attachment-details')?.closest('.attachment-info, .save-ready')
        || field.closest('.save-ready');

        let id = null;

        // Strategy 0: Classic Editor — read the actual <img> node TinyMCE
        // has selected. WordPress tags inserted images with a "wp-image-NNN"
        // class, where NNN is the real attachment ID — far more reliable
        // here than anything in the Image Details dialog's own DOM.
        const activeEd = window.tinymce?.activeEditor || window.tinymce?.EditorManager?.activeEditor;
        const selectedNode = activeEd?.selection?.getNode?.();
        if (selectedNode) {
            const imgEl = selectedNode.tagName === 'IMG' ? selectedNode : selectedNode.querySelector?.('img');
            const imgClass = imgEl ? imgEl.className : (selectedNode.className || '');
            const m = imgClass.match(/wp-image-(\d+)/) || (selectedNode.outerHTML || '').match(/wp-image-(\d+)/);
            if (m) id = m[1];
        }

        if (!id && context) {
            // Strategy 1: edit link href contains post=NNN
            const editLink =
                context.querySelector('.edit-attachment, .view-attachment') ||
                context.closest('.media-item')?.querySelector('.edit-attachment');
            if (editLink && editLink.href) {
                const m = editLink.href.match(/post=(\d+)/);
                if (m) id = m[1];
            }

            // Strategy 2: field name contains [NNN]
            if (!id && field.name) {
                const m = field.name.match(/\[(\d+)\]/);
                if (m) id = m[1];
            }

            // Strategy 3: data-id on container or ancestor
            if (!id) {
                const withDataId = context.closest('[data-id]') || context.querySelector('[data-id]');
                if (withDataId) id = withDataId.dataset.id;
            }

            // Strategy 4: Classic standalone page fallback query parameter
            if (!id) {
                const urlParams = new URLSearchParams(window.location.search);
                if (urlParams.has('post')) {
                    id = urlParams.get('post');
                }
            }

            // Strategy 5: Image Details inline popup field extraction
            if (!id) {
                const hiddenIdInput = context.querySelector('input.attachment-id, input[name="attachment_id"]');
                if (hiddenIdInput) {
                    id = hiddenIdInput.value;
                }
            }
        }

        if (id) field.dataset.pollyAttachmentId = id;
        return id;
    }

    // -------------------------------------------------------------------------
    // Plupload row injection (media-new.php)
    // -------------------------------------------------------------------------

    /**
     * For the legacy bulk uploader, WordPress doesn't render an alt text field
     * at all. We detect completed upload rows (they have an .edit-attachment link
     * once done) and inject our own field directly into the DOM.
     */
    function injectUploaderFields() {
        document.querySelectorAll('.media-item').forEach(row => {
            if (row.dataset.pollyInjected) return;

            // Only process rows where the upload is complete (edit link present).
            const editLink = row.querySelector('.edit-attachment');
            if (!editLink) return;

            const match = editLink.href.match(/post=(\d+)/);
            if (!match) return;
            const attachmentId = match[1];

            row.dataset.pollyInjected = 'true';

            if (window.wp?.media?.attachment && wp.media.attachment(attachmentId).get('type') && wp.media.attachment(attachmentId).get('type') !== 'image') return;
            const imgEl = row.querySelector('.pinkynail, .thumbnail img, img');
            if (imgEl?.src?.includes('/wp-includes/images/media/')) return;

            const details = row.querySelector('.attachment-details');
            if (!details) return;

            const container = document.createElement('div');
            container.className = 'polly-list-field-container';
            container.dataset.id = attachmentId;
            container.innerHTML = `
                <div class="polly-field-header">
                    <label class="polly-custom-field-label">Alt Text</label>
                    <div class="polly-char-counter">0 characters</div>
                </div>
                <textarea
                    class="polly-list-alt-field polly-uploader-field"
                    placeholder="Please add alternative text for blind and low-vision users"
                ></textarea>
            `;
            details.appendChild(container);
            // initPolly will pick up the new textarea on the next observer tick.
        });
    }

    // -------------------------------------------------------------------------
    // Field initialisation
    // -------------------------------------------------------------------------

    const ALT_FIELD_SELECTORS = [
        '#attachment-details-alt-text',
        '.setting[data-setting="alt"] textarea',
        'textarea[data-setting="alt"]',
        '.polly-list-alt-field',
        '#attachment_alt',
        '.image-details input#alt',
        '.image-details textarea'
    ].join(',');

    function initPolly() {
        const allAltFields = document.querySelectorAll(
            '#attachment-details-alt-text, .polly-list-alt-field, [data-setting="alt"] textarea, [data-setting="alt"] input, .components-textarea-control__input, #attachment_alt, .image-details input, .image-details textarea'
        );

        allAltFields.forEach(field => {
            if (!field) return;

            // 1. Ensure structural target wrappers and counts exist right away
            ensureCounterExists(field);
            updateCharCounter(field);

            // If the operational action button layout row hasn't been built for this field yet, rig it up
            const containerNode = field.closest('.polly-list-field-container, .media-item, .setting, .attachment-details, td, .image-details');
            
            // Safety Check: Avoid capturing Caption fields or double-injecting UI frames
            const isAltField = field.id.includes('alt') || field.dataset.setting === 'alt' || field.classList.contains('polly-list-alt-field') || field.classList.contains('components-textarea-control__input') || field.placeholder.includes('alt');
            const isAlreadyInjected = containerNode && (containerNode.classList.contains('polly-ui-ready') || containerNode.querySelector('.polly-gen-btn'));

            if (containerNode && isAltField && !isAlreadyInjected) {
                containerNode.classList.add('polly-ui-ready');
                setupFieldUI(field);
            }

            // 2. Prevent stacking identical listener loops if already initialized
            if (field.dataset.pollyInit === "true") return;
            field.dataset.pollyInit = "true";

            // 3. Attach active tracking behavior to user modifications
            field.addEventListener('input', () => {
                updateCharCounter(field);
                updateButtonLabel(field);
            });

            field.addEventListener('blur', () => {
                if (field.dataset.pollySkipNextBlurSave === 'true') {
                    delete field.dataset.pollySkipNextBlurSave;
                    return;
                }
                const id = resolveAttachmentId(field);
                if (id) {
                    saveAltText(id, field.value);
                }
            });
        });
    }

    /**
     * Defensive layout utility ensuring structural elements exist
     * before running live width budget evaluations.
     */
    function ensureCounterExists(field) {
        let counter = document.querySelector(`.polly-char-counter[data-for="${field.id}"]`);
        if (counter) return;

        // Is it a Gutenberg sidebar field? Find the master control container.
        if (field.classList.contains('components-textarea-control__input') || field.id.includes('gutenberg')) {
            const baseControl = field.closest('.components-base-control');
            // Support both standard wrappers and direct label placements
            const labelTarget = baseControl ? (baseControl.querySelector('.components-base-control__label-container') || baseControl.querySelector('.components-base-control__label')) : null;
            
            if (labelTarget && !baseControl.querySelector('.polly-char-counter')) {
                const span = document.createElement('div');
                span.className = 'polly-char-counter';
                span.setAttribute('data-for', field.id || '');
                span.style.cssText = 'margin-left: auto; font-weight: normal; font-size: 12px; display: inline-block;';
                labelTarget.appendChild(span);
            }
        } else {
            // Standard media template fallback
            const ancestor = field.closest('.polly-list-field-container, .polly-btn-wrapper, .media-sidebar, .attachment-details, .setting, .media-item, .media-frame-side');
            if (!ancestor) return;
        }
    }

    function setupFieldUI(field) {
        field.placeholder = 'Please add alternative text for blind and low-vision users';

        if (!field.id) {
            field.id = 'polly-field-' + Math.random().toString(36).slice(2, 9);
        }

        const internalId = field.id;
        const parent = field.parentNode;
        if (!parent) {
            console.warn('🦜 POLLY: field has no parentNode, skipping:', field);
            return;
        }

        // --- Header (label + character counter) ---
        const existingHeader = field.closest(
            '.polly-list-field-container, .media-item, .setting'
        )?.querySelector('.polly-field-header');

        const nativeLabel = field.closest('.setting')?.querySelector('label.name');

        let pollyHeaderEl = existingHeader || nativeLabel || null;

        if (!existingHeader && !nativeLabel) {
            const header = document.createElement('div');
            header.className = 'polly-field-header';
            header.innerHTML = `
                <label class="polly-custom-field-label" for="${internalId}">Alt Text</label>
                <div class="polly-char-counter" data-for="${internalId}">0 characters</div>
            `;
            parent.insertBefore(header, field);
            pollyHeaderEl = header;
        } else {
            let counter = existingHeader?.querySelector('.polly-char-counter');
            if (!counter) {
                // Native label exists but no counter yet — inject one after the label
                counter = document.createElement('div');
                counter.className = 'polly-char-counter';
                counter.dataset.for = internalId;
                counter.textContent = '0 characters';
                const labelEl = nativeLabel || existingHeader;
                labelEl.insertAdjacentElement('afterend', counter);
            } else {
                counter.dataset.for = internalId;
            }
        }

        // --- Wrapper + Generate button ---
        if (parent.querySelector('.polly-action-row')) return; // Extra absolute duplicate shield

        const wrapper = document.createElement('div');
        wrapper.className = 'polly-btn-wrapper';
        parent.insertBefore(wrapper, field);
        wrapper.appendChild(field);

        const actionRow = document.createElement('div');
        actionRow.className = 'polly-action-row';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'polly-gen-btn';
        btn.dataset.for = internalId;
        btn.textContent = 'Preview and Generate';
        btn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const id = resolveAttachmentId(field);
            const livePageContext = isElementorEditor() ? getElementorPageContext() : mediaModalPageContext;
            if (isElementorEditor()) renderPageContext(livePageContext, pollyHeaderEl, 'beforebegin');
            triggerGeneration(field, id, livePageContext);
        };

        actionRow.appendChild(btn);

        const wrapperParent = wrapper.parentNode;
        if (!wrapperParent) {
            console.warn('🦜 POLLY: wrapper was detached before actionRow could be inserted — retrying in 500ms');
            setTimeout(initPolly, 500);
            return;
        }
        wrapperParent.insertBefore(actionRow, wrapper.nextSibling);

        // --- Standards advisor ---
        const advisor = document.createElement('span');
        advisor.className = 'polly-standards-text';
        advisor.textContent =
            'Alt text should describe what sighted visitors see in the image. ' +
            'Aim for around 125 characters. Avoid starting with "image of" or "photo of".';
        actionRow.parentNode.insertBefore(advisor, actionRow.nextSibling);

        // --- Decorative toggle ---
        const decoWrap = document.createElement('div');
        decoWrap.className = 'polly-decorative-wrap';
        const decoId = 'polly-deco-' + internalId;
        decoWrap.innerHTML = `
            <label for="${decoId}">
                <input type="checkbox" id="${decoId}" class="polly-decorative-check">
                Decorative
            </label>
            <span class="decorative-notice">Blind and low-vision users don't need a description of this image.</span>
        `;
        advisor.parentNode.insertBefore(decoWrap, advisor.nextSibling);

        const decoCheck = decoWrap.querySelector('.polly-decorative-check');

        // --- Page context preview (Gutenberg + Elementor) ---
        let mediaModalPageContext = null;
        if (document.body.classList.contains('block-editor-page') && window.wp?.data) {
            try {
                const selectedBlock = wp.data.select('core/block-editor').getSelectedBlock();
                if (selectedBlock?.name === 'core/image') {
                    mediaModalPageContext = getGutenbergPageContext(selectedBlock);
                    renderPageContext(mediaModalPageContext, pollyHeaderEl, 'beforebegin');
                }
            } catch (e) {
                console.warn('🦜 POLLY: Could not build page context for media modal:', e);
            }
        } else if (isElementorEditor()) {
            try {
                mediaModalPageContext = getElementorPageContext();
                if (!mediaModalPageContext.paragraphsBefore && !mediaModalPageContext.paragraphsAfter) {
                    const tceContext = getTinyMCEPageContext();
                    if (tceContext.paragraphsBefore || tceContext.paragraphsAfter || tceContext.isFunctional) {
                        mediaModalPageContext = tceContext;
                    }
                }
                renderPageContext(mediaModalPageContext, pollyHeaderEl, 'beforebegin');
            } catch (e) {
                console.warn('🦜 POLLY: Could not build Elementor page context for media modal:', e);
            }
        } else {
            try {
                const tceContext = getTinyMCEPageContext();
                if (tceContext.paragraphsBefore || tceContext.paragraphsAfter || tceContext.isFunctional) {
                    mediaModalPageContext = tceContext;
                }
                renderPageContext(mediaModalPageContext, pollyHeaderEl, 'beforebegin');
            } catch (e) {
                console.warn('🦜 POLLY: Could not build TinyMCE page context:', e);
            }
        }

        decoCheck.addEventListener('change', () => {
            const id = resolveAttachmentId(field);
            if (decoCheck.checked) {
                field.value = '';
                field.disabled = true;
                field.classList.remove('missing-alt');
                field.placeholder = 'Purely decorative elements don\'t need alternative text.';
                btn.style.display = 'none';
                updateCharCounter(field);
                syncClassicEditorAlt(field, '', id);
                if (id) saveAltText(id, '', true);
            } else {
                field.disabled = false;
                btn.style.display = 'flex';
                field.placeholder = 'Please add alternative text for blind and low-vision users';
                if (!field.value.trim()) {
                    field.classList.add('missing-alt');
                }
                syncClassicEditorAlt(field, field.value, id);
                if (id) saveAltText(id, field.value, false);
            }
            field.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }

// -------------------------------------------------------------------------
    // Alt text tips (cycled in the dialog while Polly is generating)
    // -------------------------------------------------------------------------

    const ALT_TEXT_TIPS = [
        'Keep it snappy — aim for about 20% shorter than a standard text message, roughly 125 characters or less.',
        'Skip "image of" or "photo of" — screen readers already announce that it\'s an image.',
        'Lead with the main subject first in case someone moves on before the description finishes.',
        'Describe what\'s actually visible — save interpretation and assumptions for the caption, not the alt text.',
        'If there\'s text inside the image, decide whether it needs to be transcribed into the alt text.',
        'Purely decorative? If it adds no understanding or emotional response to the page, there\'s a checkbox below for that — no alt text needed at all.',
        'Avoid repeating words already in the caption or surrounding text — alt text should add information.',
        'Keep sentences plain and simple — screen readers read alt text aloud, word for word.',
    ];

    const TIP_ROTATION_MS = 10000;

    // -------------------------------------------------------------------------
    // AI generation
    // -------------------------------------------------------------------------

    async function geminiRequest(proxyForm, retries = 3, delayMs = 5000) {
        // Use the localized config URL, or fall back to the native WP global object, or build a hardcoded default path
        const targetAjaxUrl = (config && config.ajaxUrl) 
            ? config.ajaxUrl 
            : (window.ajaxurl || '/wp-admin/admin-ajax.php');

        for (let attempt = 1; attempt <= retries; attempt++) {
            const response = await fetch(targetAjaxUrl, {
                method: 'POST',
                body: proxyForm
            });

            const proxyData = await response.json();

            if (proxyData.success) return proxyData;

            const is429 = response.status === 429 ||
                (proxyData.data?.message || '').toLowerCase().includes('resource exhausted') ||
                (proxyData.data?.message || '').toLowerCase().includes('429');

            if (is429 && attempt < retries) {
                const wait = delayMs * attempt;
                console.warn(`🦜 POLLY: Rate limited (attempt ${attempt}/${retries}). Retrying in ${wait / 1000}s…`);
                await new Promise(resolve => setTimeout(resolve, wait));
                continue;
            }

            throw new Error(proxyData.data?.message || 'Proxy error.');
        }
    }

    async function triggerGeneration(field, attachmentId, pageContext = null) {
        const btn = document.querySelector(`.polly-gen-btn[data-for="${field.id}"]`);
        const originalLabel = btn ? btn.textContent : 'Preview and Generate';
        if (btn) {
            btn.textContent = 'Thinking…';
            btn.disabled = true;
        }

        const original = field.value.trim();
        field.dataset.pollyOriginalAlt = original;

        // 1. If in Media Library and no active editor context was passed, discover
        // usages on the server — but don't pick one yet. That happens after the
        // image is resolved, via a picker the user actually gets to choose from.
        let selectedUsageTarget = null;
        let availableUsages = [];

        if (isUploadScreen() && !pageContext && attachmentId) {
            try {
                const usagesForm = new FormData();
                usagesForm.append('action', 'polly_get_usages');
                usagesForm.append('nonce', config.nonce);
                usagesForm.append('attachment_id', attachmentId);

                const usageResp = await fetch(config.ajaxUrl, { method: 'POST', body: usagesForm });
                const usageData = await usageResp.json();
                if (usageData.success && usageData.data?.usages?.length) {
                    availableUsages = usageData.data.usages;
                }
            } catch (err) {
                console.warn('🦜 POLLY: Could not retrieve server-side usages:', err);
            }
        }

        // Try Backbone model first — most reliable in media modal contexts
        let apiSrc = null;
        let highResSrc = null;

        if (attachmentId && window.wp?.media?.attachment) {
            const model = wp.media.attachment(attachmentId);
            if (!model.get('url')) {
                try {
                    await new Promise((resolve, reject) => {
                        model.fetch({ success: resolve, error: reject });
                    });
                } catch (e) {
                    console.warn('🦜 POLLY: Could not fetch attachment model:', e);
                }
            }
            const url = model.get('url') || model.get('sizes')?.full?.url || model.get('sizes')?.large?.url;
            if (url) {
                highResSrc = url;
                apiSrc = model.get('sizes')?.medium?.url
                    || model.get('sizes')?.thumbnail?.url
                    || url;
            }
        }

        if (!apiSrc) {
            const containerNode = field.closest('.embed-media-settings') ||
                field.closest('.polly-list-field-container, .media-item, .setting, .attachment-details, td');
            let imgEl = containerNode
                ? containerNode.querySelector('.column-thumbnail img, .pinkynail, .details-image, .thumbnail img, img')
                : null;

            if ((!imgEl || !imgEl.src) && document.querySelector('.media-modal')) {
                const selected = document.querySelector('.media-modal .attachment.selected, .media-modal [data-id].selected');
                imgEl = selected
                    ? selected.querySelector('img')
                    : document.querySelector('.media-modal .attachment-details .thumbnail img');
            }

            if (!imgEl || !imgEl.src) {
                alert("🦜 Polly can't see the image. Try opening the attachment directly.");
                btn.textContent = originalLabel;
                btn.disabled = false;
                return;
            }

            highResSrc = getHighResUrl(imgEl.src);
            apiSrc = imgEl.src;
        }

        // 2. Now that we can show the image, let the user pick which usage (if any)
        // to tailor this generation for — the choice drives the prompt context below
        // AND which instance gets saved to, later in modalCtl.populate's callback.
        let activeContext = pageContext;
        if (!activeContext && availableUsages.length > 1) {
            selectedUsageTarget = await promptForUsageInstance(highResSrc, availableUsages, btn);
            if (selectedUsageTarget) {
                activeContext = {
                    isFunctional: !!selectedUsageTarget.isFunctional,
                    functionalRole: selectedUsageTarget.functionalRole || '',
                    destination: selectedUsageTarget.destination || '',
                    destinationTitle: selectedUsageTarget.destinationTitle || '',
                    paragraphsBefore: selectedUsageTarget.paragraphsBefore || '',
                    paragraphsAfter: selectedUsageTarget.paragraphsAfter || ''
                };
            }
        } else if (!activeContext && availableUsages.length === 1) {
            selectedUsageTarget = availableUsages[0];
            activeContext = {
                isFunctional: !!selectedUsageTarget.isFunctional,
                functionalRole: selectedUsageTarget.functionalRole || '',
                destination: selectedUsageTarget.destination || '',
                destinationTitle: selectedUsageTarget.destinationTitle || '',
                paragraphsBefore: selectedUsageTarget.paragraphsBefore || '',
                paragraphsAfter: selectedUsageTarget.paragraphsAfter || ''
            };
        }

        // Open the dialog right away — image on top, tips on the bottom —
        // while Polly is still talking to the AI.
        const modalCtl = showGeneratingModal(highResSrc, btn, activeContext);
        const mimeType = mimeTypeFromUrl(highResSrc);

        let contextBlock = '';
        if (activeContext && (activeContext.paragraphsBefore || activeContext.paragraphsAfter)) {
            contextBlock =
                `SURROUNDING PAGE TEXT:\n` +
                (activeContext.paragraphsBefore ? `Before the image: "${activeContext.paragraphsBefore}"\n` : '') +
                (activeContext.paragraphsAfter ? `After the image: "${activeContext.paragraphsAfter}"\n` : '') +
                `\nUse this surrounding text to decide which visible details matter most. ` +
                `Don't just restate a fact the text already gives (a name, a place, a number) — ` +
                `but let it steer which visual elements you foreground. ` +
                `At least the first variation should connect what's visible in the image and what the surrounding text is about.\n\n`;
        }

        let prompt = '';
        if (activeContext?.isFunctional) {
            const role = activeContext.functionalRole || 'link';
            const dest = activeContext.destinationTitle 
                ? `"${activeContext.destinationTitle}" (URL: ${activeContext.destination})` 
                : (activeContext.destination ? `URL/Action: "${activeContext.destination}"` : 'the linked destination/action');

            prompt =
                `You are an accessibility and WCAG expert writing functional alternative text for an image that acts as a ${role}.\n\n` +
                `FUNCTIONAL IMAGE CONTEXT:\n` +
                `- Role: ${role}\n` +
                `- Target/Destination: ${dest}\n` +
                (contextBlock ? contextBlock : '') +
                `Generate exactly ${config.choiceCount} concise alt text options following these strict rules:\n\n` +
                `RULES:\n` +
                `- Stating the destination or initiated action is mandatory. Describe WHERE the link goes or WHAT the button does, NOT what the image looks like.\n` +
                `- NEVER start with or include words like "link to", "go to", "open", "click here", "image of", or "graphic of". Screen readers announce the link/button role automatically.\n` +
                `- Keep each option concise (under 125 characters), ideally 2 to 6 words (e.g. "Contact Support", "2026 Annual Report PDF", "Acme Home").\n` +
                `- Return valid JSON array of objects with exact keys:\n` +
                `  - "alt": (string) Concise destination/action name under 125 characters.\n` +
                `  - "focus": (string) "Link Destination" or "Button Action".\n` +
                `  - "explanation": (string) Brief educational explanation of why this conveys the link target without redundant filler words.\n\n` +
                `Return ONLY the JSON array.`;
        } else {
            prompt =
                `You are an accessibility expert writing alt text for a web image. ` +
                `Generate exactly ${config.choiceCount} distinct alt text variations following these rules:\n\n` +
                `RULES:\n` +
                `- Each alt text must be between 100 and 125 characters.\n` +
                `- Do NOT begin with "image of", "photo of", "picture of", or similar.\n` +
                `- Write in plain language, present tense, active voice.\n` +
                `- STRICTLY VISUAL: Describe only what is physically visible in the image. Do NOT include narrative commentary, ` +
                `metaphorical interpretations, or explain how the image relates to the page text within the "alt" field itself.\n` +
                `- If the image relates to the surrounding text, that connection belongs ONLY in the "explanation" field.\n\n` +
                contextBlock +
                `VARIATIONS:\n` +
                `Foreground a DIFFERENT visual element in each variation as the opening focus.\n\n` +
                `Return ONLY a valid JSON array of objects with these exact keys:\n` +
                `- "alt": (string) 100-125 characters. Purely visual description.\n` +
                `- "focus": (string) Short noun phrase naming the foregrounded element.\n` +
                `- "explanation": (string) One sentence explaining why this framing provides useful context, ` +
                `explicitly stating how this visual element supports the surrounding page text.\n\n` +
                `Do not include any text outside the JSON array.`;
        }


        try {
            let imageData;
            try {
                imageData = await getBase64(apiSrc);
            } catch (fetchErr) {
                throw new Error(`Could not load image for analysis: ${fetchErr.message}`);
            }

            const payload = JSON.stringify({
                contents: [{
                    parts: [
                        { text: prompt },
                        { inline_data: { mime_type: mimeType, data: imageData } }
                    ]
                }],
                generationConfig: { responseMimeType: 'application/json' }
            });

            const proxyForm = new FormData();
            proxyForm.append('action', 'polly_gemini_proxy');
            proxyForm.append('nonce', config.nonce);
            proxyForm.append('model', config.model);
            proxyForm.append('payload', payload);

            const proxyData = await geminiRequest(proxyForm);
            const data = proxyData.data;
            if (!data.candidates?.[0]?.content?.parts?.[0]?.text) {
                throw new Error('Unexpected response shape from Gemini API.');
            }

            const rawText = data.candidates[0].content.parts[0].text
                .replace(/^```json\s*/i, '')
                .replace(/^```\s*/i, '')
                .replace(/```\s*$/i, '')
                .trim();
            const rawChoices = JSON.parse(rawText);
            const choices = rawChoices.map(c => ({
                alt: c.alt || c.text || '',
                explanation: config.includeExplanation
                    ? (c.focus ? `Image focus: ${c.focus}. ${c.explanation || ''}`.trim() : (c.explanation || null))
                    : null,
            }));

            modalCtl.populate(choices, field, original, (selectedText) => {
                if (selectedUsageTarget) {
                    // Save specifically to Gutenberg block or Elementor widget
                    const instanceForm = new FormData();
                    instanceForm.append('action', 'polly_save_instance_alt');
                    instanceForm.append('nonce', config.nonce);
                    instanceForm.append('post_id', selectedUsageTarget.post_id);
                    instanceForm.append('attachment_id', attachmentId);
                    instanceForm.append('type', selectedUsageTarget.type);
                    instanceForm.append('instance_id', selectedUsageTarget.instance_id);
                    instanceForm.append('alt_text', selectedText);
                    fetch(config.ajaxUrl, { method: 'POST', body: instanceForm })
                        .then(r => r.json())
                        .then(r => {
                            if (!r.success) {
                                console.error('🦜 POLLY: Instance save failed:', r.data?.message);
                                alert(`🦜 Saved the general alt text, but couldn't save it to this specific spot on the page: ${r.data?.message || 'unknown error'}`);
                            }
                        })
                        .catch(err => console.error('🦜 POLLY: Instance save request failed:', err));
                }

                if (attachmentId) saveAltText(attachmentId, selectedText, false, !!selectedUsageTarget);
                if (selectedUsageTarget) field.dataset.pollyInstanceSaved = 'true';
                if (selectedUsageTarget) {
                    field.value = field.dataset.pollyOriginalAlt || '';
                    field.dispatchEvent(new Event('input', { bubbles: true }));
                    if (window.wp?.media?.attachment) {
                        wp.media.attachment(attachmentId).set('alt', field.dataset.pollyOriginalAlt || '');
                    }
                }
                updateCharCounter(field);
                updateButtonLabel(field);

                if (config.removeTitle) {
                    const container = field.closest(
                        '.attachment-details, .media-sidebar, .media-frame-side, ' +
                        '.media-modal, .setting, .media-item, tr'
                    );
                    const titleField = container
                        ? (container.querySelector('input[data-setting="title"]') ||
                           container.querySelector('input[name*="[attachment_title]"]') ||
                           document.querySelector('#attachment-details-title'))
                        : null;
                    if (titleField) {
                        titleField.value = '';
                        titleField.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                }
            });

        } catch (err) {
            const isSize = err.message.includes('Resource exhausted') || err.message.includes('429');
            const isJson = err instanceof SyntaxError || err.message.includes('JSON');

            let errorMsg = '🦜 Polly Error: ' + err.message;

            if (isJson) {
                errorMsg = "🦜 Polly Error: Blimey, the AI model is still getting its sea-legs and sent back a scrambled message! Please try clicking the button again in a few moments.";
            } else if (isSize) {
                errorMsg += '\n\nTip: If your image is very large, try optimising it first (under 1MB works best).';
            }

            if (modalCtl.isDismissed()) {
                alert(errorMsg);
                setTimeout(() => btn.focus({ focusVisible: true }), 50);
            } else {
                modalCtl.showError(errorMsg, () => triggerGeneration(field, attachmentId), field, attachmentId, selectedUsageTarget);
            }
        } finally {
            btn.textContent = originalLabel;
            btn.disabled = false;
        }
    }

    // -------------------------------------------------------------------------
    // Choice modal
    // -------------------------------------------------------------------------

    function buildAltModalShell(imgSrc) {
        document.getElementById('polly-alt-modal-overlay')?.remove();
        document.getElementById('polly-alt-modal')?.remove();

        const overlay = document.createElement('div');
        overlay.id = 'polly-alt-modal-overlay';

        const modal = document.createElement('div');
        modal.id = 'polly-alt-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');

        modal.innerHTML = `
            <div class="polly-modal-image-container" tabindex="0" aria-label="Preview of image being described">
                <img src="${imgSrc}" alt="">
            </div>
            <div class="polly-modal-header" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <h3 style="margin:0;"></h3>
            </div>
            <div class="polly-modal-body"></div>
        `;


        const imgContainer = modal.querySelector('.polly-modal-image-container');
        const img = imgContainer.querySelector('img');
        img.onload = () => {
            imgContainer.scrollTop = (imgContainer.scrollHeight - imgContainer.clientHeight) / 2;
        };
        if (img.complete) {
            imgContainer.scrollTop = (imgContainer.scrollHeight - imgContainer.clientHeight) / 2;
        }

        return {
            overlay,
            modal,
            body: modal.querySelector('.polly-modal-body'),
            headerEl: modal.querySelector('.polly-modal-header h3'),
        };
    }

    /**
     * When Polly discovers multiple places this attachment is used, ask which one to
     * tailor the generated alt text for before calling the AI — the choice determines
     * both the prompt context and which instance gets saved to later.
     * Resolves to the chosen usage object, or null for "Global Default".
     */
    function promptForUsageInstance(imgSrc, usages, triggerBtn) {
        return new Promise((resolve) => {
            const { overlay, modal, body, headerEl } = buildAltModalShell(imgSrc);
            modal.setAttribute('aria-label', 'Choose Where This Alt Text Applies');
            headerEl.textContent = '🦜 Which spot on the ship?';

            body.innerHTML = `
                <p class="polly-modal-intro">
                    This image shows up in more than one place. Pick where you'd like this alt text tailored for —
                    Polly will use that page's surrounding text to steer the AI.
                </p>
                <select class="polly-usage-select" aria-label="Where to tailor alt text for"></select>
                <div class="polly-modal-btn-row" style="margin-top:20px;">
                    <button type="button" id="polly-usage-continue-btn" class="button button-primary" style="flex:1; height:50px;">Continue</button>
                </div>
            `;

            const select = body.querySelector('.polly-usage-select');
            let selected = null; // null = Global Default

            function addOption(labelText, usage) {
                const option = document.createElement('option');
                option.value = usage ? `${usage.type}-${usage.post_id}-${usage.instance_id}` : 'global';
                option.textContent = labelText;
                select.appendChild(option);
            }

            addOption('Global Default (no specific page context)', null);
            usages.forEach((usage) => {
                const typeLabel = usage.type === 'elementor' ? 'Elementor Widget' : (usage.type === 'classic' ? 'Classic Content' : 'Gutenberg Block');
                const altPreview = usage.current_alt
                    ? `"${usage.current_alt.length > 40 ? usage.current_alt.slice(0, 40) + '…' : usage.current_alt}"`
                    : 'no alt set';
                const roleTag = usage.isFunctional ? '🔗 Functional' : '🖼 Visual only';
                addOption(`${usage.post_title} — ${typeLabel} [${roleTag}] (currently: ${altPreview})`, usage);
            });

                        const trigger = triggerBtn || document.activeElement;
            function finish(result) {
                overlay.remove();
                modal.remove();
                if (trigger) trigger.focus();
                resolve(result);
            }

            overlay.onclick = () => finish(null);
            modal.addEventListener('polly-close', () => finish(null));
            body.querySelector('#polly-usage-continue-btn').onclick = () => {
                const val = select.value;
                const chosen = val === 'global'
                    ? null
                    : usages.find(u => `${u.type}-${u.post_id}-${u.instance_id}` === val) || null;
                finish(chosen);
            };

            document.body.appendChild(overlay);
            document.body.appendChild(modal);
            select.focus({ focusVisible: true });
            trapFocus(modal);
        });
    }

    /**
     * Opens the alt-text dialog immediately — image preview on top, a rotating
     * tip on the bottom — while Polly is still waiting on the AI response.
     * Returns a controller used to later fill in real choices, show an error,
     * or check whether the person already dismissed it.
     */
    function showGeneratingModal(imgSrc, triggerBtn, pageContext = null) {
        const { overlay, modal, body, headerEl } = buildAltModalShell(imgSrc);
        modal.setAttribute('aria-label', 'Generating Alt Text');
        headerEl.textContent = '🦜 Hang tight…';

        body.innerHTML = `
            <p class="polly-modal-intro">
                Get a good look at the image and think about it in its context while I'm working on some alt text options for you…
            </p>
            <div class="polly-tip-rotator" aria-live="polite">
                <span class="polly-tip-text"></span>
            </div>
            <div class="polly-modal-btn-row">
                <button type="button" id="polly-generating-cancel-btn" class="button polly-cancel-btn">Cancel</button>
            </div>
        `;

        const generatingContextBox = buildPageContextBox(pageContext, 'generating');
        if (generatingContextBox) body.insertBefore(generatingContextBox, body.firstChild);

        const tipText = body.querySelector('.polly-tip-text');
        let tipIndex = Math.floor(Math.random() * ALT_TEXT_TIPS.length);
        tipText.textContent = ALT_TEXT_TIPS[tipIndex];
        const tipInterval = setInterval(() => {
            tipIndex = (tipIndex + 1) % ALT_TEXT_TIPS.length;
            tipText.textContent = ALT_TEXT_TIPS[tipIndex];
        }, TIP_ROTATION_MS);

        const trigger = triggerBtn || document.activeElement;
        let dismissed = false;

        function dismiss() {
            if (dismissed) return;
            dismissed = true;
            clearInterval(tipInterval);
            overlay.remove();
            modal.remove();
            if (trigger) trigger.focus();
        }

        modal.addEventListener('polly-close', dismiss);
        overlay.onclick = dismiss;

        document.body.appendChild(overlay);
        document.body.appendChild(modal);
        
        // Target the newly interactive image frame for instant keyboard engine tracking
        const imgContainer = modal.querySelector('.polly-modal-image-container');
        if (imgContainer) {
            imgContainer.focus();
        } else {
            modal.setAttribute('tabindex', '-1');
            modal.focus();
        }

        function advanceToNextMissing(savedText) {
            if (dismissed) return;
            clearInterval(tipInterval);

            const remaining = checkCompliance();
            if (remaining.length === 0) {
                headerEl.textContent = '🦜 All Done!';
                const doneMessage = isElementorEditor()
                    ? 'Alt text queued up. All images on this page will have alt text when you publish or update this page. Note: click into another element to enable the Publish button, then publish.'
                    : 'Alt text applied! All images on this page now have descriptions.';
                modal.querySelector('.polly-modal-next-btn')?.remove();
                body.innerHTML = `
                    <div style="text-align:center; padding:20px 10px;">
                        <p style="font-size:16px; font-weight:600; color:#1e8e3e; margin-bottom:15px;">
                            ✅ ${doneMessage}
                        </p>
                        <button type="button" id="polly-done-close-btn" class="button button-primary polly-footer-btn" style="min-width:140px;">Close</button>
                    </div>
                `;
                body.querySelector('#polly-done-close-btn').onclick = dismiss;
                body.querySelector('#polly-done-close-btn').focus();
                return;
            }

            headerEl.textContent = '🦜 Alt Text Saved';

            const header = modal.querySelector('.polly-modal-header');
            header.querySelector('.polly-modal-next-btn')?.remove();

            const headerNextBtn = document.createElement('button');
            headerNextBtn.type = 'button';
            headerNextBtn.className = 'button button-primary button-small polly-modal-next-btn';
            headerNextBtn.style.cssText = 'margin-left:auto; font-weight:600;';
            headerNextBtn.innerHTML = `Jump to Next Missing Alt (${remaining.length}) &rarr;`;
            header.appendChild(headerNextBtn);

            body.innerHTML = `
                <div style="text-align:center; padding:15px 10px;">
                    <p style="font-size:15px; margin-bottom:12px; color:#2c3338;">
                        Saved: <em>"${escapeHtml(savedText)}"</em>
                    </p>
                    <p style="font-size:14px; font-weight:600; color:#2271b1; margin-bottom:18px;">
                        ${remaining.length} image${remaining.length > 1 ? 's' : ''} still missing alternative text.
                    </p>
                    <div style="display:flex; justify-content:center; gap:10px;">
                        <button type="button" id="polly-modal-advance-btn" class="button button-primary" style="height:40px; padding:0 18px; font-size:14px; font-weight:600;">
                            Jump to Next Missing Alt &rarr;
                        </button>
                        <button type="button" id="polly-modal-done-btn" class="button" style="height:40px; padding:0 14px;">
                            Done for now
                        </button>
                    </div>
                </div>
            `;

            const goToNext = (e) => {
                if (e) e.preventDefault();
                const nextRemaining = checkCompliance();
                if (nextRemaining.length === 0) {
                    dismiss();
                    return;
                }
                const nextField = nextRemaining[0];
                const nextContainer = nextField.closest('.polly-list-field-container, .media-item, .setting, .attachment-details, tr');
                if (nextContainer) {
                    nextContainer.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
                const nextId = resolveAttachmentId(nextField);
                dismiss();
                setTimeout(() => {
                    triggerGeneration(nextField, nextId);
                }, 100);
            };

            headerNextBtn.onclick = goToNext;
            body.querySelector('#polly-modal-advance-btn').onclick = goToNext;
            body.querySelector('#polly-modal-done-btn').onclick = dismiss;

            body.querySelector('#polly-modal-advance-btn').focus();
        }

        return {

            isDismissed: () => dismissed,

            showError(message, onRetry, field = null, attachmentId = null, selectedUsageTarget = null) {
                if (dismissed) return;
                clearInterval(tipInterval);
                headerEl.textContent = '🦜 Squawk! AI is busy or unavailable — Add alt text manually, or retry';
                modal.setAttribute('aria-label', 'Alt Text Generation Error & Manual Entry');

                const initialValue = field ? field.value : '';
                const tipsList = ALT_TEXT_TIPS.map(tip => `<li style="margin-bottom:6px;">${escapeHtml(tip)}</li>`).join('');

                body.innerHTML = `
                    <p style="font-size:14px; line-height:1.5; color:#d63638; margin-bottom:15px;">
                        ${message.replace(/\n/g, '<br>')}
                    </p>
                    <div style="margin-bottom:18px;">
                        <label for="polly-manual-alt-input" style="display:block; font-weight:600; font-size:13px; margin-bottom:6px; color:#2c3338;">
                            Write your alt text here:
                        </label>
                        <textarea id="polly-manual-alt-input" class="polly-choice-textarea" style="width:100%; min-height:80px; margin:0 0 6px 0;" placeholder="Describe what you see in the image context...">${escapeHtml(initialValue)}</textarea>
                        <div id="polly-manual-char-counter" class="polly-choice-char-count ${initialValue.length > 125 ? 'over-limit' : ''}" style="font-size:11px; font-weight:600;">${initialValue.length} characters${initialValue.length > 125 ? ' — Try to keep the alt to 125 characters or below.' : ''}</div>
                    </div>
                    <div class="polly-modal-btn-row" style="display:flex; gap:10px; margin-bottom:20px;">
                        <button type="button" id="polly-manual-apply-btn" class="button button-primary" style="flex:1; height:42px; font-weight:600;">Apply Alt Text</button>
                        <button type="button" id="polly-error-retry-btn" class="button" style="flex:1; height:42px;">Retry Generation</button>
                        <button type="button" id="polly-error-close-btn" class="button" style="height:42px; color:#666;">Close</button>
                    </div>
                    <div style="padding:14px; background:#f0f6fb; border-left:4px solid #2271b1; border-radius:6px;">
                        <strong style="display:block; margin-bottom:8px; font-size:13px; color:#1d2327;">💡 Suggestions for writing effective alt text:</strong>
                        <ul style="margin:0; padding-left:18px; font-size:12px; line-height:1.5; color:#3c434a;">
                            ${tipsList}
                        </ul>
                    </div>
                `;

                const errorContextBox = buildPageContextBox(pageContext, 'setup');
                if (errorContextBox) body.insertBefore(errorContextBox, body.firstChild);

                const textarea = body.querySelector('#polly-manual-alt-input');
                const counter = body.querySelector('#polly-manual-char-counter');

                if (textarea && counter) {
                    textarea.addEventListener('input', () => {
                        const len = textarea.value.length;
                        const isOver = len > 125;
                        counter.textContent = `${len} characters${isOver ? ' — Try to keep the alt to 125 characters or below.' : ''}`;
                        counter.classList.toggle('over-limit', isOver);
                    });
                }

                body.querySelector('#polly-manual-apply-btn').onclick = () => {
                    const userAlt = textarea ? textarea.value.trim() : '';
                    if (field) {
                        field.value = userAlt;
                        field.classList.remove('missing-alt');
                        updateCharCounter(field);
                        updateButtonLabel(field);
                        field.dispatchEvent(new Event('input', { bubbles: true }));
                        syncClassicEditorAlt(field, userAlt, attachmentId);
                    }
                    if (selectedUsageTarget) {
                        const instanceForm = new FormData();
                        instanceForm.append('action', 'polly_save_instance_alt');
                        instanceForm.append('nonce', config.nonce);
                        instanceForm.append('post_id', selectedUsageTarget.post_id);
                        instanceForm.append('attachment_id', attachmentId);
                        instanceForm.append('type', selectedUsageTarget.type);
                        instanceForm.append('instance_id', selectedUsageTarget.instance_id);
                        instanceForm.append('alt_text', userAlt);
                        fetch(config.ajaxUrl, { method: 'POST', body: instanceForm }).catch(err => console.error('🦜 POLLY: Instance save error:', err));
                    } 
                    if (attachmentId) saveAltText(attachmentId, userAlt, false, !!selectedUsageTarget);
                    if (selectedUsageTarget) {
                        field.value = field.dataset.pollyOriginalAlt || '';
                        field.dispatchEvent(new Event('input', { bubbles: true }));
                    if (window.wp?.media?.attachment) {
                        wp.media.attachment(attachmentId).set('alt', field.dataset.pollyOriginalAlt || '');
                    }
                }
                    advanceToNextMissing(userAlt);
                };

                body.querySelector('#polly-error-close-btn').onclick = dismiss;
                body.querySelector('#polly-error-retry-btn').onclick = () => {
                    dismiss();
                    if (onRetry) onRetry();
                };

                if (textarea) textarea.focus();
            },

            populate(choices, field, original, onSelect) {
                if (dismissed) return;
                clearInterval(tipInterval);
                headerEl.textContent = '🦜 Choose Alt Text';
                modal.setAttribute('aria-label', 'Choose Alt Text');
                body.innerHTML = '';

                const contextBox = buildPageContextBox(pageContext, 'presented');
                if (contextBox) body.appendChild(contextBox);

                const options = [];
                if (original) options.push({ alt: original, label: 'ORIGINAL', explanation: 'Your current text.' });
                choices.forEach(c => options.push({ 
                    ...c, 
                    label: pageContext?.isFunctional ? 'DESTINATION' : 'AI OPTION',
                    isFunctional: !!pageContext?.isFunctional
                }));


                options.forEach(opt => {
                    const item = document.createElement('div');
                    item.className = 'polly-choice-item';

                    const selectBtn = document.createElement('button');
                    selectBtn.type = 'button';
                    selectBtn.className = 'polly-choice-select-btn';
                    selectBtn.setAttribute('aria-label', `Select ${opt.label}: ${opt.alt}`);

                    const tag = document.createElement('span');
                    tag.className = `polly-choice-tag polly-tag-${opt.label.toLowerCase()}`;
                    tag.textContent = opt.label;

                    const content = document.createElement('div');
                    content.className = 'polly-choice-content';
                    content.textContent = opt.alt;

                    const charCount = document.createElement('div');
                    charCount.className = 'polly-choice-char-count';
                    charCount.textContent = `${opt.alt.length} characters`;
                    charCount.classList.toggle('over-limit', opt.alt.length > 125);

                    selectBtn.appendChild(tag);
                    selectBtn.appendChild(content);
                    selectBtn.appendChild(charCount);

                    if (opt.explanation) {
                        const expl = document.createElement('div');
                        expl.className = 'polly-choice-explanation';
                        expl.textContent = opt.explanation;
                        selectBtn.appendChild(expl);
                    }

                    item.appendChild(selectBtn);

            if (opt.alt.length > 125) {
                        const fitBtn = document.createElement('button');
                        fitBtn.type = 'button';
                        fitBtn.className = 'polly-modal-fit-btn';
                        fitBtn.textContent = 'Make it Fit';
                
                fitBtn.onclick = async (e) => {
                    e.stopPropagation();
                    const originalFitLabel = fitBtn.textContent;
                    fitBtn.textContent = 'Fitting…';
                    fitBtn.disabled = true;

                    // Text-only prompt for rapid, inexpensive compression
                    const fitPrompt = 
                        `You are an accessibility expert. Compress the following alternative text so it fits perfectly under a strict 125-character budget. ` +
                        `It must remain descriptive, active-voice, and retain the primary visual focus. ` +
                        `Return ONLY the refined alt text string under 125 characters, with no extra commentary or markdown code blocks.\n\n` +
                        `Text to compress: "${opt.alt}"`;

                    const fitPayload = JSON.stringify({
                        contents: [{
                            parts: [{ text: fitPrompt }]
                        }]
                    });

                    const fitForm = new FormData();
                    fitForm.append('action', 'polly_gemini_proxy');
                    fitForm.append('nonce', config.nonce);
                    fitForm.append('model', config.model);
                    fitForm.append('payload', fitPayload);

                    try {
                        const proxyData = await geminiRequest(fitForm);
                        const data = proxyData.data;
                        if (!data.candidates?.[0]?.content?.parts?.[0]?.text) {
                            throw new Error('Unexpected response shape from Gemini API.');
                        }
                        
                        let refinedText = data.candidates[0].content.parts[0].text.trim();
                        // Clean up any stray quotes the AI might wrap around the response
                        refinedText = refinedText.replace(/^["']|["']$/g, '').trim();

                        // Synchronize the component data and UI elements instantly
                        opt.alt = refinedText;
                        content.textContent = refinedText;
                        charCount.textContent = `${refinedText.length} characters`;
                        charCount.classList.toggle('over-limit', refinedText.length > 125);
                        
                        // Update the screen-reader label attribute on the primary select card
                        selectBtn.setAttribute('aria-label', `Select ${opt.label}: ${refinedText}`);

                        // If it successfully hit the budget, destroy the button gracefully
                        if (refinedText.length <= 125) {
                            fitBtn.remove();
                        } else {
                            fitBtn.textContent = originalFitLabel;
                            fitBtn.disabled = false;
                        }

                    } catch (err) {
                        alert('Your text got caught in a squall! Polly Error: ' + err.message);
                        fitBtn.textContent = originalFitLabel;
                        fitBtn.disabled = false;
                    }
                };
                item.appendChild(fitBtn);
            }

                    const editBtn = document.createElement('button');
                    editBtn.type = 'button';
                    editBtn.className = 'polly-modal-edit-btn';
                    editBtn.textContent = 'Edit';
                    editBtn.dataset.state = 'edit';
                    item.appendChild(editBtn);

                    selectBtn.onclick = () => {
                        const textarea = item.querySelector('.polly-choice-textarea');
                        const finalVal = textarea ? textarea.value : content.textContent;
                        field.value = finalVal;
                        field.classList.remove('missing-alt');
                        updateCharCounter(field);
                        updateButtonLabel(field);
                        field.dispatchEvent(new Event('input', { bubbles: true }));
                        syncClassicEditorAlt(field, finalVal);
                        if (onSelect) onSelect(finalVal);

                        advanceToNextMissing(finalVal);
                    };


                    editBtn.onclick = (e) => {
                        e.stopPropagation();
                        if (editBtn.dataset.state === 'edit') {
                            const textarea = document.createElement('textarea');
                            textarea.className = 'polly-choice-textarea';
                            textarea.value = content.textContent;
                            item.appendChild(textarea);
                            editBtn.textContent = 'Apply';
                            editBtn.dataset.state = 'apply';
                            textarea.addEventListener('input', () => {
                                charCount.textContent = `${textarea.value.length} characters`;
                                charCount.classList.toggle('over-limit', textarea.value.length > 125);
                            });
                            textarea.addEventListener('click', (e) => e.stopPropagation());
                            textarea.focus();
                        } else {
                            selectBtn.click();
                        }
                    };

                    body.appendChild(item);
                });

                const modalDecoWrap = document.createElement('div');
                modalDecoWrap.className = 'polly-decorative-wrap';
                const modalDecoId = 'polly-modal-deco-' + field.id;
                modalDecoWrap.innerHTML = `
                    <label for="${modalDecoId}">
                        <input type="checkbox" id="${modalDecoId}" class="polly-modal-decorative-check">
                        This image is decorative
                    </label>
                    <span class="decorative-notice">Blind and low-vision users don't need a description of this image. Selecting this will clear the alt text field.</span>
                `;
                body.appendChild(modalDecoWrap);

                const modalDecoCheck = modalDecoWrap.querySelector('.polly-modal-decorative-check');
                modalDecoCheck.addEventListener('change', () => {
                    if (modalDecoCheck.checked) {
                        field.value = '';
                        field.disabled = true;
                        field.classList.remove('missing-alt');
                        updateCharCounter(field);

                        const pageDecoCheck = document.querySelector(`#polly-deco-${field.id}`);
                        if (pageDecoCheck && !pageDecoCheck.checked) {
                            pageDecoCheck.checked = true;
                            pageDecoCheck.dispatchEvent(new Event('change', { bubbles: true }));
                        }

                        const id = resolveAttachmentId(field);
                        if (id) saveAltText(id, '', true);
                        advanceToNextMissing('Marked as decorative');
                    }
                });

                const cancelBtn = document.createElement('button');
                cancelBtn.type = 'button';
                cancelBtn.className = 'polly-footer-btn';
                cancelBtn.textContent = 'Keep Current & Close';
                cancelBtn.onclick = dismiss;
                body.appendChild(cancelBtn);

                const firstChoice = body.querySelector('.polly-choice-select-btn');
                if (firstChoice) {
                    firstChoice.focus({ focusVisible: true });
                } else {
                    modal.focus();
                }
            },
        };
    }

    function getTinyMCEPageContext() {
        const context = { isFunctional: false, functionalRole: '', destination: '', destinationTitle: '', paragraphsBefore: '', paragraphsAfter: '' };
        const activeEd = window.tinymce?.activeEditor || window.tinymce?.EditorManager?.activeEditor;
        if (!activeEd) return context;

        try {
            const node = activeEd.selection?.getNode?.();
            if (!node) return context;

            const imgEl = node.tagName === 'IMG' ? node : node.querySelector?.('img');
            const linkParent = (imgEl || node).closest?.('a');
            if (linkParent) {
                context.isFunctional = true;
                context.functionalRole = 'link';
                context.destination = linkParent.getAttribute('href') || '';
            }

            const body = activeEd.getBody?.();
            if (body) {
                const allNodes = Array.from(body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote'));
                const target = imgEl || node;
                let pBefore = '', pAfter = '';
                allNodes.forEach(el => {
                    const txt = (el.innerText || el.textContent || '').trim();
                    if (txt.length <= 15) return;
                    const pos = el.compareDocumentPosition(target);
                    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) pBefore = txt;
                    else if ((pos & Node.DOCUMENT_POSITION_PRECEDING) && !pAfter) pAfter = txt;
                });
                context.paragraphsBefore = pBefore;
                context.paragraphsAfter = pAfter;
            }
        } catch (e) {
            console.warn('🦜 POLLY: Error building TinyMCE page context:', e);
        }
        return context;
    }

    // Walks sibling blocks (via the block data model, not the DOM) to find
    // preceding/following paragraph-like text — the Gutenberg equivalent of
    // the Chrome extension's DOM-based extractImageContext().
    function getGutenbergPageContext(block) {
        const context = { isFunctional: false, functionalRole: '', destination: '', destinationTitle: '', paragraphsBefore: '', paragraphsAfter: '' };
        if (!block || !window.wp?.data) return context;

        // 1. Direct link attribute detection
        if (block.attributes?.href && block.attributes.href.trim() !== '') {
            context.isFunctional = true;
            context.functionalRole = 'link';
            context.destination = block.attributes.href;
        }

        // 2. DOM anchor/button wrapper inspection
        if (!context.isFunctional && block.clientId) {
            const blockDOM = document.getElementById(`block-${block.clientId}`);
            const linkParent = blockDOM?.querySelector('a') || blockDOM?.closest('a');
            const buttonParent = blockDOM?.querySelector('button') || blockDOM?.closest('button');
            if (linkParent) {
                context.isFunctional = true;
                context.functionalRole = 'link';
                context.destination = linkParent.getAttribute('href') || linkParent.getAttribute('aria-label') || '';
            } else if (buttonParent) {
                context.isFunctional = true;
                context.functionalRole = 'button';
                context.destination = buttonParent.getAttribute('aria-label') || buttonParent.innerText?.trim() || buttonParent.type || 'Button trigger';
            }
        }

        const TEXT_BLOCKS = ['core/paragraph', 'core/heading', 'core/list', 'core/quote'];

        function stripTags(html) {
            const tmp = document.createElement('div');
            tmp.innerHTML = html || '';
            return (tmp.textContent || '').trim();
        }

        function extractBlockText(b) {
            if (!b || !TEXT_BLOCKS.includes(b.name)) return '';
            const txt = stripTags(b.attributes?.content || '');
            return txt.length > 20 ? txt : '';
        }

        try {
            const editorSelect = wp.data.select('core/block-editor');
            let rootClientId = editorSelect.getBlockRootClientId(block.clientId);
            let siblings = editorSelect.getBlocks(rootClientId || undefined);
            let index = siblings.findIndex(b => b.clientId === block.clientId);

            // If the image is alone inside a wrapper (e.g. a single Column),
            // step up one level and look at the wrapper's own siblings instead.
            if (siblings.length <= 1 && rootClientId) {
                const parentRoot = editorSelect.getBlockRootClientId(rootClientId);
                const parentSiblings = editorSelect.getBlocks(parentRoot || undefined);
                const parentIndex = parentSiblings.findIndex(b => b.clientId === rootClientId);
                if (parentIndex !== -1) {
                    siblings = parentSiblings;
                    index = parentIndex;
                }
            }

            if (index === -1) return context;

            let hBefore = null, pBefore = null;
            for (let i = index - 1; i >= 0 && (!hBefore || !pBefore); i--) {
                const b = siblings[i];
                const txt = extractBlockText(b);
                if (!txt) continue;
                if (b.name === 'core/heading' && !hBefore) hBefore = { i, txt: `**${txt}**` };
                else if (b.name !== 'core/heading' && !pBefore) pBefore = { i, txt };
            }

            let hAfter = null, pAfter = null;
            for (let i = index + 1; i < siblings.length && (!hAfter || !pAfter); i++) {
                const b = siblings[i];
                const txt = extractBlockText(b);
                if (!txt) continue;
                if (b.name === 'core/heading' && !hAfter) hAfter = { i, txt: `**${txt}**` };
                else if (b.name !== 'core/heading' && !pAfter) pAfter = { i, txt };
            }

            context.paragraphsBefore = [hBefore, pBefore].filter(Boolean).sort((a, b) => a.i - b.i).map(x => x.txt).join('\n\n');
            context.paragraphsAfter = [hAfter, pAfter].filter(Boolean).sort((a, b) => a.i - b.i).map(x => x.txt).join('\n\n');
        } catch (e) {
            console.warn('🦜 POLLY: Error building Gutenberg page context:', e);
        }

        return context;
    }

    // Locates the widget currently selected in Elementor via elementor.selection,
    // finds its real node inside the preview iframe's DOM, and walks sibling
    // .elementor-element wrappers for text — the Elementor equivalent of the
    // Chrome extension's DOM-based extractImageContext().
    function getElementorPageContext() {
        const context = { isFunctional: false, functionalRole: '', destination: '', destinationTitle: '', paragraphsBefore: '', paragraphsAfter: '' };
        if (!window.elementor?.selection) return context;

        try {
            const el = elementor.selection.getElements()[0];
            if (!el || !el.id) return context;

            // Direct model settings inspection
            const settings = el.model?.get('settings');
            const linkSettings = settings?.get ? settings.get('link') : settings?.link;
            if (linkSettings?.url) {
                context.isFunctional = true;
                context.functionalRole = 'link';
                context.destination = linkSettings.url;
            }

            const iframeDoc = document.querySelector('#elementor-preview-iframe')?.contentDocument;
            if (!iframeDoc) return context;

            const widgetEl = iframeDoc.querySelector(`[data-id="${el.id}"]`);
            if (!widgetEl) return context;

            // 1. Functional role check (image wrapped in a link or button)
            const linkParent = widgetEl.querySelector('a') || widgetEl.closest('a');
            const buttonParent = widgetEl.querySelector('button, [role="button"]') || widgetEl.closest('button, [role="button"]');
            if (linkParent) {
                context.isFunctional = true;
                context.functionalRole = 'link';
                context.destination = linkParent.getAttribute('href') || linkParent.getAttribute('aria-label') || context.destination || '';
                return context;
            } else if (buttonParent) {
                context.isFunctional = true;
                context.functionalRole = 'button';
                context.destination = buttonParent.getAttribute('aria-label') || buttonParent.innerText?.trim() || 'Interactive button';
                return context;
            }

            // Helper: pull paragraph-like text out of a sibling .elementor-element wrapper
            function extractTextFromWrapper(wrapperEl) {
                if (!wrapperEl || wrapperEl.nodeType !== 1) return [];
                const texts = Array.from(wrapperEl.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote'))
                    .map(p => p.innerText ? p.innerText.trim() : '')
                    .filter(txt => txt.length > 20);
                if (texts.length > 0) return texts;
                const fallback = wrapperEl.innerText ? wrapperEl.innerText.trim() : '';
                return (fallback.length > 20 && fallback.length < 1500) ? [fallback] : [];
            }

            const allElements = Array.from(iframeDoc.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, blockquote'))
                .filter(el => !widgetEl.contains(el) && (el.innerText || '').trim().length > 15);

            let hBefore = null, pBefore = null;
            let hAfter = null, pAfter = null;

            allElements.forEach(el => {
                const txt = el.innerText.trim();
                const isH = /^H[1-6]$/i.test(el.tagName);
                const pos = el.compareDocumentPosition(widgetEl);

                if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
                    if (isH) hBefore = { el, txt: `**${txt}**` };
                    else pBefore = { el, txt };
                } else if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
                    if (isH && !hAfter) hAfter = { el, txt: `**${txt}**` };
                    else if (!isH && !pAfter) pAfter = { el, txt };
                }
            });

            context.paragraphsBefore = [hBefore, pBefore].filter(Boolean)
                .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
                .map(x => x.txt).join('\n\n');

            context.paragraphsAfter = [hAfter, pAfter].filter(Boolean)
                .sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
                .map(x => x.txt).join('\n\n');
        } catch (e) {
            console.warn('🦜 POLLY: Error building Elementor page context:', e);
        }

        return context;
    }
    // -------------------------------------------------------------------------
    // Gutenberg image block helper
    // -------------------------------------------------------------------------
    function initGutenbergSidebarWatcher() {
        if (!document.body.classList.contains('block-editor-page')) return;

        let lastImageBlock = null; // { clientId, fieldValue, isDecorative }

        // Check if a block is an image block with missing alt
        function checkBlockOnLeave(clientId) {
            if (!clientId || suppressBlockLeaveCheck || document.getElementById('polly-enforcement-overlay')) return;
            try {
                const block = wp.data.select('core/block-editor').getBlock(clientId);
                if (!block || block.name !== 'core/image') return;
                
                const alt = block.attributes?.alt ?? '';
                const hasDecoClass = block.attributes?.className?.includes('is-decorative') || false;
                
                // Read live checkbox from sidebar UI container frame if it's currently drawn on screen
                const liveDecoCheck = document.querySelector('.polly-decorative-check');
                const isLiveChecked = liveDecoCheck ? liveDecoCheck.checked : false;

                if (!alt.trim() && !hasDecoClass && !isLiveChecked) {
                    showEnforcementModal(
                        null,
                        1,
                        'Continue anyway',
                        null,
                        'This image has no alt text. Blind and low-vision visitors won\'t know what it shows.',
                        () => {
                            suppressBlockLeaveCheck = true;
                            // 1. Re-select the block and open the sidebar layout tree
                            wp.data.dispatch('core/block-editor').selectBlock(clientId);
                            wp.data.dispatch('core/edit-post')?.openGeneralSidebar('edit-post/block');
                            setTimeout(() => { suppressBlockLeaveCheck = false; }, 500);

                            // 2. Wait a brief cycle for the sidebar elements to draw into the DOM
                            setTimeout(() => {
                                const gutenbergBtn = document.querySelector('.components-panel__body .polly-gen-btn, .polly-action-row .polly-gen-btn');
                                if (gutenbergBtn) {
                                    gutenbergBtn.focus();
                                    gutenbergBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                }
                            }, 150); // Small 150ms delay gives Gutenberg room to complete its generation setup
                        }
                    );
                }
            } catch (e) {
                console.warn('🦜 POLLY: Error checking block on leave:', e);
            }
        }

        // Subscribe to block selection changes
        if (window.wp?.data) {
            let previousClientId = null;
            wp.data.subscribe(() => {
                try {
                    const selectedBlock = wp.data.select('core/block-editor').getSelectedBlock();
                    const currentClientId = selectedBlock?.clientId || null;

                    if (previousClientId && previousClientId !== currentClientId) {
                        checkBlockOnLeave(previousClientId);
                    }
                    previousClientId = currentClientId;
                } catch (e) {
                    // silently ignore
                }
            });
        }

        const gutenbergObserver = new MutationObserver(() => {
            const altLabel = [...document.querySelectorAll('.components-base-control__label')]
                .find(el => el.textContent.trim() === 'Alternative text');
            if (!altLabel) return;

            const field = altLabel.closest('.components-base-control')
                ?.querySelector('textarea.components-textarea-control__input');
            if (!field || field.dataset.pollyReady) return;

            field.dataset.pollyReady = 'true';

            const getBlockData = () => {
                try {
                    const block = wp.data.select('core/block-editor').getSelectedBlock();
                    return block || null;
                } catch (e) {
                    return null;
                }
            };

            const getAttachmentId = () => getBlockData()?.attributes?.id || null;

            renderPageContext(getGutenbergPageContext(getBlockData()), field.closest('.components-base-control'), 'beforebegin');

            // Give the field a stable operational ID for character counting lookups
            if (!field.id) {
                field.id = 'polly-gutenberg-field-' + (getAttachmentId() || Math.random().toString(36).slice(2, 9));
            }

            // Let the global framework draw the counter and handle initial layout states
            ensureCounterExists(field);
            updateCharCounter(field);

            // --- Generate button ---
            const actionRow = document.createElement('div');
            actionRow.className = 'polly-action-row';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'polly-gen-btn';
            btn.textContent = field.value.trim() ? 'Preview and Refine' : 'Preview and Generate';
            btn.onclick = (e) => {
                e.preventDefault();
                const id = getAttachmentId();
                if (!id) {
                    alert('🦜 Polly: Please click the image block first so Polly knows which image to describe.');
                    return;
                }
                if (!field.id) field.id = 'polly-gutenberg-field-' + id;
                btn.dataset.for = field.id;
                activeClientId = getBlockData()?.clientId || activeClientId;
                const pageContext = getGutenbergPageContext(getBlockData());
                renderPageContext(pageContext, field.closest('.components-base-control'), 'beforebegin');
                triggerGeneration(field, String(id), pageContext);
            };
            actionRow.appendChild(btn);
            field.closest('.components-base-control').after(actionRow);

            // --- Decorative checkbox ---
            const decoWrap = document.createElement('div');
            decoWrap.className = 'polly-decorative-wrap';
            const decoId = 'polly-gutenberg-deco-' + (getAttachmentId() || Math.random().toString(36).slice(2));
            decoWrap.innerHTML = `
                <label for="${decoId}">
                    <input type="checkbox" id="${decoId}" class="polly-decorative-check">
                    Decorative
                </label>
                <span class="decorative-notice">Blind and low-vision users don't need a description of this image.</span>
            `;
            actionRow.after(decoWrap);

            const decoCheck = decoWrap.querySelector('.polly-decorative-check');

            // Sync initial decorative state from block attributes OR underlying attachment fallback model
            const initialBlock = getBlockData();
            let activeClientId = initialBlock?.clientId || null;
            let attachmentIsDecorative = false;
            const attachId = getAttachmentId();
            if (attachId && window.wp?.media?.attachment) {
                const attachModel = wp.media.attachment(attachId);
                attachmentIsDecorative = attachModel.get('is_decorative') || false;
            }

            if (initialBlock?.attributes?.className?.includes('is-decorative') || attachmentIsDecorative) {
                decoCheck.checked = true;
                field.disabled = true;
                if (attachmentIsDecorative && initialBlock && !initialBlock.attributes?.className?.includes('is-decorative')) {
                    // Update Gutenberg block attributes to instantly catch up to Media Library state
                    const currentClass = initialBlock.attributes?.className || '';
                    wp.data.dispatch('core/block-editor').updateBlockAttributes(
                        initialBlock.clientId,
                        { className: (currentClass + ' is-decorative').trim(), alt: '' }
                    );
                }
            }

            decoCheck.addEventListener('change', () => {
                const block = getBlockData();
                if (!block) return;
                
                // Securely resolve the counter instance for this specific Gutenberg layout block
                const baseControl = field.closest('.components-base-control');
                const counter = baseControl ? baseControl.querySelector('.polly-char-counter') : null;

                if (decoCheck.checked) {
                    field.value = '';
                    field.disabled = true;
                    field.classList.remove('missing-alt');
                    if (counter) {
                        counter.textContent = '0 characters';
                        counter.classList.remove('over-limit');
                    }
                    // Add is-decorative class to block attributes
                    const currentClass = block.attributes?.className || '';
                    if (!currentClass.includes('is-decorative')) {
                        wp.data.dispatch('core/block-editor').updateBlockAttributes(
                            block.clientId,
                            { className: (currentClass + ' is-decorative').trim(), alt: '' }
                        );
                    }
                } else {
                    field.disabled = false;
                    // Remove is-decorative from block attributes
                    const currentClass = (block.attributes?.className || '')
                        .replace('is-decorative', '').trim();
                    wp.data.dispatch('core/block-editor').updateBlockAttributes(
                        block.clientId,
                        { className: currentClass }
                    );
                }
            });

            // --- Update counter and button label on input ---
            field.addEventListener('input', () => {
                // Route through central framework to evaluate the 125 ch limit and deploy "Make it Fit"
                updateCharCounter(field);
                updateButtonLabel(field);
                
                // Also sync alt text back to block attributes
                const targetClientId = activeClientId || getBlockData()?.clientId;
                if (targetClientId) {
                    wp.data.dispatch('core/block-editor').updateBlockAttributes(
                        targetClientId,
                        { alt: field.value }
                    );
                }
            });
        });

        gutenbergObserver.observe(document.body, { childList: true, subtree: true });
    }

    initGutenbergSidebarWatcher();
    initGutenbergPublishWizard();

    // -------------------------------------------------------------------------
    // Elementor media modal watcher
    // -------------------------------------------------------------------------
    

    function initElementorWatcher() {
        // Strategy 1: watch for .media-modal being added to the DOM
        const elementorObserver = new MutationObserver((mutations) => {
            for (const m of mutations) {
                for (const node of m.addedNodes) {
                    if (node.nodeType !== 1) continue;
                    if (node.matches?.('.media-modal') || node.querySelector?.('.media-modal')) {
                        waitForAltField();
                        return;
                    }
                }
            }
            // Strategy 2: also watch for .media-modal becoming visible
            // (Elementor may show/hide an existing node rather than add a new one)
            const existing = document.querySelector('.media-modal');
            if (existing && existing.offsetParent !== null && !existing.dataset.pollyWatching) {
                existing.dataset.pollyWatching = 'true';
                waitForAltField();
            }
        });
        elementorObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });

        // Strategy 3: if the modal is already in the DOM and visible on load, catch it immediately
        const existing = document.querySelector('.media-modal');
        if (existing && existing.offsetParent !== null) {
            existing.dataset.pollyWatching = 'true';
            waitForAltField();
        }
    }

    function waitForAltField() {
        const maxWait = 30000; // bumped to 30s to match your slow Local env
        const interval = 300;
        let elapsed = 0;

        const poll = setInterval(() => {
            elapsed += interval;
            const field = document.querySelector('#attachment-details-alt-text');

            if (field && !field.dataset.pollyReady) {
                clearInterval(poll);
                initPolly();
            } else if (field && field.dataset.pollyReady) {
                clearInterval(poll);
            } else if (elapsed >= maxWait) {
                clearInterval(poll);
                console.warn('🦜 POLLY: Timed out waiting for alt field after 30s. Field never appeared.');
            }
        }, interval);
    }

    initElementorWatcher();
    // -------------------------------------------------------------------------
    // Gutenberg media inserter intercept
    // -------------------------------------------------------------------------
    /**
     * Watch for Gutenberg's media modal Insert button and intercept clicks
     * when the selected attachment has no alt text.
     */
    function initMediaInsertIntercept() {
        if (!isEditScreen()) return;

        const mediaModalObserver = new MutationObserver(() => {
            // Look for the Insert/Select button in the Gutenberg media modal.
            const insertBtn = document.querySelector(
                '.media-modal .media-button-select, ' +
                '.media-modal .media-button-insert'
            );
            if (!insertBtn || insertBtn.dataset.pollyGuarded) return;
            insertBtn.dataset.pollyGuarded = 'true';

            insertBtn.addEventListener('click', (e) => {
                if (insertGuardSuppressed) return;
                // Find the selected attachment in the media modal.
                const selected = document.querySelector(
                    '.media-modal .attachment.selected, ' +
                    '.media-modal [data-id].selected'
                );
                if (!selected) return;

                const attachmentId = selected.dataset.id;
                if (!attachmentId) return;

                // Check alt text from the input field in the modal sidebar,
                // and also from Backbone's in-memory model as a fallback.
                const altField = document.querySelector(
                    '.media-modal .attachment-details input[data-setting="alt"], ' +
                    '.media-modal .setting[data-setting="alt"] input, ' +
                    '.media-modal #attachment-details-alt-text'
                );
                const altFromField = altField ? altField.value.trim() : null;

                // Check Backbone model.
                let altFromModel = null;
                let isDecorativeModel = false;
                if (window.wp?.media?.attachment) {
                    const model = wp.media.attachment(attachmentId);
                    altFromModel = model.get('alt') || null;
                    isDecorativeModel = model.get('is_decorative') || false;
                }

                const alt = altFromField ?? altFromModel ?? '';

                if (!alt.trim() && !isDecorativeModel) {
                    e.preventDefault();
                    e.stopPropagation();

                    // Focus the alt field in the modal if we can find it.
                    const focusTarget = altField || document.querySelector(
                        '.media-modal .attachment-details [data-setting="alt"] input'
                    );

                    showEnforcementModal(
                        null,
                        1,
                        'Insert anyway',
                        focusTarget,
                        'This image has no alt text. Blind and low-vision visitors won\'t know what it shows.'
                    );
                }
            }, true);
        });

        mediaModalObserver.observe(document.body, { childList: true, subtree: true });
    }

    initMediaInsertIntercept();

    // -------------------------------------------------------------------------
    // MutationObserver
    // -------------------------------------------------------------------------

    let observerFireCount = 0;
    let debounceTimer = null;
    const observer = new MutationObserver((mutations) => {
        const relevant = mutations.some(m =>
            [...m.addedNodes].some(n => {
                if (n.nodeType !== 1) return false;
                return (
                    n.matches?.('.media-item, .polly-list-field-container, .attachment-details, .media-frame, [data-setting="alt"], .image-details') ||
                    n.querySelector?.('.media-item, .polly-list-alt-field, [data-setting="alt"], #attachment-details-alt-text, .image-details')
                );
            })
        );
        if (!relevant) return;

        observerFireCount++;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            observer.disconnect();
            initPolly();
            observer.observe(document.body, { childList: true, subtree: true });
        }, 400);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    observer.disconnect();
    initPolly();
    observer.observe(document.body, { childList: true, subtree: true });

    // -------------------------------------------------------------------------
    // Page-wide Gutenberg Save/Publish Interceptor Wizard (Diagnostic Version)
    // -------------------------------------------------------------------------
    function initGutenbergPublishWizard() {
        if (!document.body.classList.contains('block-editor-page')) {
            return;
        }
        if (!window.wp?.data || !window.wp?.data.select) {
            return;
        }

        let wasSaving = false;
        let bypassCompliance = false;

        wp.data.subscribe(() => {
            try {
                const editorSelect = wp.data.select('core/editor');
                if (!editorSelect) return;

                const isSaving = editorSelect.isSavingPost();
                const isPublishing = editorSelect.isPublishingPost();
                const isAutosaving = editorSelect.isAutosavingPost();

                if (isAutosaving) return;

                const justStartedSaving = (isSaving || isPublishing) && !wasSaving;
                wasSaving = isSaving || isPublishing;

                if (!justStartedSaving) return;

                if (bypassCompliance) {
                    bypassCompliance = false;
                    return;
                }

                const allBlocks = wp.data.select('core/block-editor').getBlocks();
                const missingImageBlocks = [];

                function findUnaltedImages(blocksList) {
                    blocksList.forEach(block => {
                        if (block.name === 'core/image') {
                            const alt = block.attributes?.alt ?? '';
                            const isDeco = block.attributes?.className?.includes('is-decorative') || false;
                            if (!alt.trim() && !isDeco) {
                                missingImageBlocks.push(block);
                            }
                        }
                        if (block.innerBlocks && block.innerBlocks.length > 0) {
                            findUnaltedImages(block.innerBlocks);
                        }
                    });
                }

                    findUnaltedImages(allBlocks);

                    if (missingImageBlocks.length > 0) {
                    wp.data.dispatch('core/editor').lockPostSaving('polly-compliance-lock');

                    showGlobalEnforcementModal(missingImageBlocks, () => {
                        bypassCompliance = true;
                        wp.data.dispatch('core/editor').unlockPostSaving('polly-compliance-lock');
                        wp.data.dispatch('core/editor').savePost();
                    }, () => {
                        wp.data.dispatch('core/editor').unlockPostSaving('polly-compliance-lock');
                        startPollyWalkthrough(missingImageBlocks);
                    });
                }
            } catch (err) {
                console.warn('Asynchronous Gutenberg compliance engine failure:', err);
            }
        });
    }

    function showGlobalEnforcementModal(blocks, onLeaveAnyway, onFixNow) {
        if (document.getElementById('polly-enforcement-overlay')) return;

        const count = blocks.length;
        const noun = count === 1 ? 'image has' : 'images have';

        const overlay = document.createElement('div');
        overlay.id = 'polly-enforcement-overlay';
        overlay.className = 'polly-alt-modal-overlay';

        const modal = document.createElement('div');
        modal.id = 'polly-enforcement-modal';
        modal.className = 'polly-modal-alert';
        modal.setAttribute('role', 'alertdialog');
        modal.setAttribute('aria-modal', 'true');
        modal.innerHTML = `
            <div class="polly-modal-header">
                <h3>🦜 Steady as she goes, Captain!</h3>
            </div>
            <div class="polly-modal-body">
                <p class="polly-enforcement-alert-text">
                    Hold fast! There are <strong>${count} hidden ${noun} no alternative text</strong> inside this post. 
                    If you publish now, assistive screen readers will miss out entirely. Let Polly guide you through them!
                </p>
                <div class="polly-modal-btn-row">
                    <button id="polly-stay-btn" class="button button-primary">✏️ Guide me through them!</button>
                    <button id="polly-leave-btn" class="button">Publish anyway</button>
                </div>
            </div>
        `;

        const cleanup = () => { overlay.remove(); modal.remove(); };

        document.body.appendChild(overlay);
        document.body.appendChild(modal);

        document.getElementById('polly-stay-btn').onclick = () => { cleanup(); onFixNow(); };
        document.getElementById('polly-leave-btn').onclick = () => { cleanup(); onLeaveAnyway(); };
        
        document.getElementById('polly-stay-btn').focus();
        trapFocus(modal);
    }

    function startPollyWalkthrough(blocks) {
        let index = 0;

        function walkNext() {
            if (index >= blocks.length) {
                // Flash an alert notice that compliance loops have resolved perfectly
                const notice = document.createElement('div');
                notice.style.cssText = 'position:fixed; bottom:20px; right:20px; background:#46b450; color:#fff; padding:15px 25px; border-radius:4px; font-weight:bold; z-index:100000; box-shadow:0 4px 12px rgba(0,0,0,0.15);';
                notice.textContent = '🦜 Splendid! All images processed successfully.';
                document.body.appendChild(notice);
                setTimeout(() => notice.remove(), 4000);
                return;
            }

            const currentBlock = blocks[index];
            suppressBlockLeaveCheck = true;
            
            // Step 1: Programmatically select the block inside Gutenberg context
            wp.data.dispatch('core/block-editor').selectBlock(currentBlock.clientId);
            setTimeout(() => { suppressBlockLeaveCheck = false; }, 500);
            
            // Step 2: Scroll the editor view surface targeting the current selected target block nodes
            setTimeout(() => {
                const DOMElement = document.getElementById(`block-${currentBlock.clientId}`);
                if (DOMElement) {
                    DOMElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }, 50);

            // Step 3: Open the right block configuration settings panel workspace
            wp.data.dispatch('core/edit-post')?.openGeneralSidebar('edit-post/block');

            // Step 4: Drop a subtle highlight notification box prompting user interaction next
            setTimeout(() => {
                const gutenbergAltField = document.querySelector('.components-panel__body textarea.components-textarea-control__input');
                const pollyGenBtn = document.querySelector('.polly-action-row .polly-gen-btn');

                if (pollyGenBtn) {
                    pollyGenBtn.focus();
                    
                    // Inject a lightweight dynamic tooltip header guide indicator
                    const tipContainer = pollyGenBtn.closest('.polly-action-row');
                    tipContainer.querySelector('.polly-wizard-step-indicator')?.remove();
                    
                    const stepIndicator = document.createElement('div');
                    stepIndicator.className = 'polly-wizard-step-indicator';
                    stepIndicator.style.cssText = 'background:#f0f6fa; border-left:4px solid #2271b1; padding:8px 12px; margin-bottom:10px; font-size:12px; display:flex; justify-content:space-between; align-items:center;';
                    stepIndicator.innerHTML = `
                        <span><strong>Image ${index + 1} of ${blocks.length}</strong> needing alt text.</span>
                        <button type="button" class="button button-small polly-wizard-next-btn">Next Image &rarr;</button>
                    `;
                    
                    stepIndicator.querySelector('button').onclick = (e) => {
                        e.preventDefault();
                        stepIndicator.remove();
                        index++;
                        walkNext();
                    };
                    
                    tipContainer.insertBefore(stepIndicator, pollyGenBtn);
                }
            }, 250);
        }

        walkNext();
    }
    // =========================================================================
    // POLLY ALT — MEDIA GRID VIEW COMPLIANCE SCANNER
    // =========================================================================
    if (window.location.pathname.indexOf('upload.php') !== -1 && !window.location.search.includes('mode=list')) {
        
        function pollyAuditMediaGrid() {
            if (typeof wp === 'undefined' || !wp.media || !wp.media.frame) return;

            var library = wp.media.frame.state().get('library');
            if (!library) return;

            var missingAltCount = 0;

            // Audit the active Backbone attachment memory models
            library.each(function(attachment) {
                var mime = attachment.get('mime');
                if (mime && mime.indexOf('image/') !== -1) {
                    var altText = attachment.get('alt');
                    if (!altText || altText.trim() === '') {
                        missingAltCount++;
                    }
                }
            });

            if (missingAltCount > 0) {
                pollyShowGridWarning(missingAltCount);
            } else {
                jQuery('#polly-grid-warning-notice').remove();
            }
        }

        function pollyShowGridWarning(count) {
            // Remove older dynamic wizard tips on this specific view to avoid interface clutter
            jQuery('.polly-wizard-step-indicator').remove();

            if (jQuery('#polly-grid-warning-notice').length === 0) {
                var noticeHtml = `
                    <div id="polly-grid-warning-notice" class="notice" style="margin: 20px 0 10px 0; padding: 14px 18px; background: #faffeb; border: 1px solid #e1ebc6; border-left: 5px solid #96be2d; border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                        <p style="margin: 0; font-size: 14px; line-height: 1.5; display: flex; align-items: center; gap: 10px; color: #2c3338;">
                            <span style="font-size: 18px; filter: drop-shadow(0 1px 1px rgba(0,0,0,0.1));">🦜</span> 
                            <span>
                                <strong>Ahoy, Admin!</strong> Polly detected <strong>${count} image(s)</strong> on this screen missing alternative text descriptions. 
                                Switch to the <a href="upload.php?mode=list" style="text-decoration: underline; font-weight: 600; color: #2271b1; transition: color 0.1s ease-in-out;">List View layout</a> to let Polly help you patch them up!
                            </span>
                        </p>
                    </div>`;
                
                jQuery('.wp-header-end').after(noticeHtml);
            } else {
                jQuery('#polly-grid-warning-notice strong:eq(1)').text(count + ' image(s)');
            }
        }

        // Wait brief second for the Backbone frame layout to mount completely
        setTimeout(function() {
            pollyAuditMediaGrid();
            if (typeof wp !== 'undefined' && wp.media && wp.media.frame && wp.media.frame.state().get('library')) {
                wp.media.frame.state().get('library').on('add remove reset', pollyAuditMediaGrid);
            }
        }, 500);
    }

    // =========================================================================
    // POLLY ALT — MEDIA LIST VIEW NAVIGATION CONTROLLER
    // =========================================================================
    if (window.location.pathname.indexOf('upload.php') !== -1 && window.location.search.includes('mode=list')) {
        
        // Step 1: Structural layout styles for the dynamic compliance framing
        jQuery('head').append(`
            <style>
                /* Class custom styles applied to empty alt containers */
                .polly-empty-alt-target textarea {
                    border: 2px solid #cc1818 !important;
                    background-color: #fff5f5 !important;
                    transition: all 0.3s ease-in-out;
                }
                /* Focus indicator active state */
                .polly-empty-alt-target.polly-active-focus textarea {
                    background-color: #ffebeb !important;
                    box-shadow: 0 0 0 2px rgba(204, 24, 24, 0.2) !important;
                }
            </style>
        `);

        jQuery(document).ready(function($) {
            var emptyAltElements = [];
            var currentNavIndex = 0;

            function pollyAnalyzeListView() {
                emptyAltElements = [];
                
                // Inspect row entries inside the main table container
                $('table.wp-list-table tbody tr').each(function() {
                    var $row = $(this);
                    var $textarea = $row.find('textarea');
                    
                    if ($textarea.length) {
                        var textVal = $textarea.val();
                        if (!textVal || textVal.trim() === '') {
                            $row.addClass('polly-empty-alt-target');
                            emptyAltElements.push($row);
                        }
                    }
                });

                if (emptyAltElements.length > 0) {
                    pollyRenderListNavigationNotice(emptyAltElements.length);
                } else {
                    $('#polly-list-nav-notice').remove();
                }
            }

            function pollyRenderListNavigationNotice(count) {
                if ($('#polly-list-nav-notice').length === 0) {
                    var noticeHtml = `
                        <div id="polly-list-nav-notice" class="notice" style="margin: 20px 0 10px 0; padding: 14px 18px; background: #faffeb; border: 1px solid #e1ebc6; border-left: 5px solid #96be2d; border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                            <p style="margin: 0; font-size: 14px; display: flex; align-items: center; justify-content: space-between; gap: 15px; color: #2c3338;">
                                <span style="display: flex; align-items: center; gap: 10px;">
                                    <span style="font-size: 18px;">🦜</span>
                                    <span>Polly found <strong id="polly-nav-count">${count} un-described image(s)</strong> in this list batch. Let's get 'em patched!</span>
                                </span>
                                <button type="button" id="polly-jump-next-btn" class="button button-primary" style="background: #2271b1; border-color: #2271b1; font-weight: 600; padding: 0 14px; height: 32px; line-height: 30px;">
                                    Jump to Next Missing Alt &rarr;
                                </button>
                            </p>
                        </div>`;
                    
                    $('.wp-header-end').after(noticeHtml);

                    // Click handler sequence jumps view target dynamically
                    $(document).on('click', '#polly-jump-next-btn', function(e) {
                        e.preventDefault();
                        
                        // Re-filter the array matrix live to drop elements that were recently filled out
                        emptyAltElements = emptyAltElements.filter(function($row) {
                            return $row.hasClass('polly-empty-alt-target');
                        });

                        if (emptyAltElements.length === 0) {
                            $('#polly-list-nav-notice').slideUp(200, function() { $(this).remove(); });
                            return;
                        }

                        if (currentNavIndex >= emptyAltElements.length) {
                            currentNavIndex = 0; // Index wrap boundaries
                        }

                        var $nextRow = emptyAltElements[currentNavIndex];
                        
                        $('.wp-list-table tr').removeClass('polly-active-focus');
                        $nextRow.addClass('polly-active-focus');

                        $('html, body').animate({
                            scrollTop: $nextRow.offset().top - 140
                        }, 400, function() {
                            $nextRow.find('textarea').first().focus();
                        });

                        currentNavIndex++;
                    });
                } else {
                    $('#polly-nav-count').text(count + ' un-described image(s)');
                }
            }

            // LIVE MONITOR MECHANISMS: Listens for textual changes or programmatic text insertions
            $(document).on('input keyup change propertychange', 'table.wp-list-table tbody tr textarea', function() {
                var $textarea = $(this);
                var $row = $textarea.closest('tr');
                
                if ($textarea.val() && $textarea.val().trim() !== '') {
                    // Strips the crimson warning classes immediately when text content appears
                    if ($row.hasClass('polly-empty-alt-target')) {
                        $row.removeClass('polly-empty-alt-target polly-active-focus');
                        
                        // Recalculate remaining empty counts to keep the upper dashboard notice accurate
                        var remainingCount = $('table.wp-list-table tbody tr.polly-empty-alt-target').length;
                        if (remainingCount > 0) {
                            $('#polly-nav-count').text(remainingCount + ' un-described image(s)');
                        } else {
                            $('#polly-list-nav-notice').slideUp(200, function() { $(this).remove(); });
                        }
                    }
                } else {
                    // Restores the warning indicators if the text gets erased manually
                    if (!$row.hasClass('polly-empty-alt-target')) {
                        $row.addClass('polly-empty-alt-target');
                        pollyAnalyzeListView();
                    }
                }
            });

            // Run latency invocation layout mount delay
            setTimeout(pollyAnalyzeListView, 500);
        });
    }

// -------------------------------------------------------------------------
// Elementor Inline Sidebar Panel Integration (Panel v1 + v2 compatible)
// -------------------------------------------------------------------------
    function getElementorImageWidgets() {
        const widgets = [];
        function walk(collection) {
            if (!collection || typeof collection.each !== 'function') return;
            collection.each(model => {
                const widgetType = model.get('widgetType');
                if (widgetType === 'image' || widgetType === 'e-image') {
                    widgets.push(model);
                }
                walk(model.get('elements'));
            });
        }
        walk(window.elementor?.elements);
        return widgets;
    }
    window.pollyDebugElementorWidgets = getElementorImageWidgets; // console test only

    function checkElementorCompliance() {
        const checks = getElementorImageWidgets().map(model => {
            const settings = model.get('settings');
            const imageSetting = settings?.get ? settings.get('image') : null;
            const attachmentId = resolveElementorAttachmentId(imageSetting);
            if (!attachmentId || !window.wp?.media?.attachment) return Promise.resolve(null);

            const attachment = wp.media.attachment(attachmentId);
            return attachment.fetch().then(() => {
                const alt = (attachment.get('alt') || '').trim();
                const isDecorative = !!attachment.get('is_decorative');
                return (!alt && !isDecorative) ? { model, attachmentId } : null;
            }).catch(() => null);
        });
        return Promise.all(checks).then(results => results.filter(Boolean));
    }
    window.pollyDebugElementorCompliance = checkElementorCompliance; // console test only

    function initElementorSidebarPanel() {
        const isElementorEditor = () =>
            document.body.classList.contains('elementor-editor-active') ||
            !!document.getElementById('elementor-editor-wrapper');
        if (!isElementorEditor()) return;

        function getVisibleElementorPanel() {
            // Modern React/MUI panel (v2) — prefer this if present and visible.
            const muiPanel = document.querySelector('.MuiDrawer-paper');
            if (muiPanel && !muiPanel.closest('[hidden], [inert]')) return muiPanel;

            // Legacy classic panel — only valid if it's not the dormant v2 shell.
            const legacyPanel = document.getElementById('elementor-panel-content-wrapper');
            if (legacyPanel && !legacyPanel.closest('[hidden], [inert]')) return legacyPanel;

            const fallback = document.getElementById('elementor-panel');
            if (fallback && !fallback.closest('[hidden], [inert]')) return fallback;

            return null; // nothing visible to inject into right now
        }

        // Atomic/MUI panel has no legacy `.elementor-control-*` classes.
        // Anchor to the semantic "Image" field label instead — stable across
        // Elementor versions, unlike the hashed `eui-xxxxx` utility classes.
        function findAtomicImageControl(panel) {
            const label = Array.from(panel.querySelectorAll('label'))
                .find(l => l.textContent.trim() === 'Image');
            return label?.closest('[data-type="settings-field"]') || null;
        }

            const panelObserver = new MutationObserver(() => {
                const panel = getVisibleElementorPanel();
                if (!panel) return;

                let activeWidget = null;
            let attachmentId = null;

            try {
                activeWidget = window.elementor?.selection?.getElements?.()[0] || null;
                if (!activeWidget) return;

                const settings = activeWidget.model?.get?.('settings');
                const imageSetting = settings?.get ? settings.get('image') : null;
                attachmentId = resolveElementorAttachmentId(imageSetting);
            } catch (e) {
                console.warn('🦜 POLLY: Could not resolve Elementor widget selection:', e);
            }

            const existingBox = document.querySelector('.polly-elementor-sidebar-container');
            if (existingBox) {
                if (attachmentId && existingBox.dataset.pollyAttachmentId === String(attachmentId)) {
                    return; // already rendered for this image
                }
                existingBox.remove();
            }

            if (!attachmentId) return;

            const targetControl = findAtomicImageControl(panel) || panel.querySelector(
                '.elementor-control-media-area, .elementor-control-media__preview, .elementor-control-image_size, .elementor-control-media, [data-setting="image_size"]'
            );
            if (!targetControl || targetControl.closest('[hidden], [inert]')) return;

            const pollyBox = document.createElement('div');
            pollyBox.className = 'polly-elementor-sidebar-container elementor-control elementor-label-inline';
            pollyBox.dataset.pollyAttachmentId = String(attachmentId);
            pollyBox.style.cssText = 'margin-top: 15px; padding: 12px; background: #f7f7f7; border: 1px solid #dcdcde; border-radius: 4px;';

            const fieldId = 'polly-elementor-sidebar-alt-' + attachmentId;
            pollyBox.innerHTML = `
                <div class="polly-list-field-container" data-id="${attachmentId}">
                    <textarea
                        id="${fieldId}"
                        class="polly-custom-textarea polly-list-alt-field polly-elementor-field"
                        placeholder="Please add alternative text for blind and low-vision users"
                        style="width:100%; min-height:70px; margin-top:6px;"
                    ></textarea>
                </div>
            `;

            targetControl.closest('.elementor-control')?.after(pollyBox) || targetControl.after(pollyBox);

            const textarea = pollyBox.querySelector('textarea');
            if (!textarea) return;

            if (attachmentId && window.wp?.media?.attachment) {
                const attachment = wp.media.attachment(attachmentId);
                attachment.fetch().done(() => {
                    textarea.value = attachment.get('alt') || '';
                    textarea.dispatchEvent(new Event('input', { bubbles: true }));
                });
            }

                    const currentImg = activeWidget.model.get('settings')?.get('image') || {};
                    if ((currentImg.alt || '') === textarea.value) return;
                    const targetContainer = activeWidget.getContainer ? activeWidget.getContainer() : activeWidget;
                    try {
                        $e.run('document/elements/settings', {
                            container: targetContainer,
                            settings: { image: { ...currentImg, alt: textarea.value } }
                        });
                        $e.internal('document/save/set-is-modified', { status: true });
                    } catch (err) {
                        console.warn('🦜 POLLY: command path failed, using model fallback:', err);
                        activeWidget.model.setSetting('image', { ...currentImg, alt: textarea.value });
                    }

            initPolly();
        });

        const panelEl = document.getElementById('elementor-panel') || document.body;
    panelObserver.observe(panelEl, { childList: true, subtree: true });
}

initElementorSidebarPanel();
function startElementorWalkthrough(items) {
    let index = 0;

    function walkNext() {
        if (index >= items.length) {
            const notice = document.createElement('div');
            notice.style.cssText = 'position:fixed; bottom:20px; right:20px; background:#46b450; color:#fff; padding:15px 25px; border-radius:4px; font-weight:bold; z-index:100000; box-shadow:0 4px 12px rgba(0,0,0,0.15);';
            notice.textContent = '🦜 Splendid! All images processed successfully.';
            document.body.appendChild(notice);
            setTimeout(() => notice.remove(), 4000);
            return;
        }

        const current = items[index];
        const modelId = current.model.id || current.model.get?.('id');

        try {
            const container = current.model.getContainer ? current.model.getContainer() : (window.elementor?.getContainer ? window.elementor.getContainer(modelId) : null);
            if (container && window.$e?.run) {
                $e.run('document/elements/select', { container });
            } else if (window.elementor?.selection) {
                elementor.selection.set(current.model);
            }
        } catch (err) {
            console.warn('🦜 POLLY: Command selection fallback:', err);
        }

        const iframeDoc = document.querySelector('#elementor-preview-iframe')?.contentDocument;
        const widgetEl = iframeDoc?.querySelector(`[data-id="${modelId}"]`);
        if (widgetEl) {
            widgetEl.click();
            widgetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }

        let retries = 0;
        const checkContainer = setInterval(() => {
            const pollyContainer = document.querySelector('.polly-elementor-sidebar-container');
            retries++;

            if (pollyContainer) {
                clearInterval(checkContainer);
                pollyContainer.scrollIntoView({ behavior: 'smooth', block: 'center' });
                pollyContainer.querySelector('.polly-wizard-step-indicator')?.remove();

                const stepIndicator = document.createElement('div');
                stepIndicator.className = 'polly-wizard-step-indicator';
                stepIndicator.style.cssText = 'background:#f0f6fa; border-left:4px solid #2271b1; padding:8px 12px; margin-bottom:10px; font-size:12px; display:flex; justify-content:space-between; align-items:center;';
                stepIndicator.innerHTML = `
                    <span><strong>Image ${index + 1} of ${items.length}</strong> needing alt text.</span>
                    <button type="button" class="button button-small polly-wizard-next-btn">Next Image &rarr;</button>
                `;

                stepIndicator.querySelector('button').onclick = (e) => {
                    e.preventDefault();
                    stepIndicator.remove();
                    index++;
                    walkNext();
                };

                pollyContainer.insertBefore(stepIndicator, pollyContainer.firstChild);
            } else if (retries > 10) {
                clearInterval(checkContainer);
                console.warn('🦜 POLLY: Could not find Polly sidebar container for image', index + 1);
            }
        }, 200);
    }

    walkNext();
}

function initElementorPublishGuard() {
    if (!document.body.classList.contains('elementor-editor-active')) return;

    let suppressElementorSaveGuard = false;

    document.addEventListener('click', (e) => {
        if (suppressElementorSaveGuard) return;
        // Scope specifically to Elementor's footer saver controls
        const clickedBtn = e.target.closest('button');
        if (!clickedBtn) return;

        // Restrict strictly to top header bar and panel footer saver containers
        const isSaverControl = clickedBtn.closest(
            '#elementor-top-bar, #elementor-header, #elementor-panel-footer, ' +
            'header, [role="group"], .MuiButtonGroup-root, .elementor-saver-button'
        );
        if (!isSaverControl) return;

        const btnText = clickedBtn.textContent.trim();
        if (!['Publish', 'Update', 'Save Draft', 'Save'].includes(btnText)) return;
        const saveBtn = clickedBtn;

        e.preventDefault();
        e.stopPropagation();

        checkElementorCompliance().then(missing => {
            if (missing.length === 0) {
                suppressElementorSaveGuard = true;
                saveBtn.click();
                setTimeout(() => { suppressElementorSaveGuard = false; }, 1000);
                return;
            }

            showGlobalEnforcementModal(missing, () => {
                // "Publish anyway"
                suppressElementorSaveGuard = true;
                saveBtn.click();
                setTimeout(() => { suppressElementorSaveGuard = false; }, 1000);
            }, () => {
                // "Guide me through them" — sequential walkthrough
                startElementorWalkthrough(missing);
            });
        });
    }, true);
}

initElementorPublishGuard();
})(jQuery);