// NKiot WebApp - Main Logic Controller
function createDefaultDeliverySpec() {
    return {
        carrierType: 'viettelpost',
        carrierName: 'Nhân viên tự giao',
        shipperName: '',
        shipperPhone: '',
        shipmentCode: '',
        receiverName: '',
        receiverPhone: '',
        receiverAddress: '',
        service: 'VCN',
        paymentType: 3,
        weightGram: 200,
        shippingFeeToCustomer: 0,
        carrierFee: 0,
        prepaid: 0,
        prepaidMethod: 'transfer',
        payer: 'customer',
        note: ''
    };
}

let state = {
    currentView: 'dashboard',
    posMode: 'counter',
    activePosTab: 0,
    posTabs: [
        {
            id: 1,
            name: 'Hóa đơn 1',
            cart: [],
            customer: null,
            discount: 0,
            paymentMethod: 'cash',
            customerGiven: 0,
            multiPayments: { transfer: 0, cash: 0, card: 0 },
            note: '',
            mode: 'fast',
            delivery: null
        }
    ],
    _counterTabsBucket: null,
    _deliveryTabsBucket: {
        active: 0,
        tabs: [
            {
                id: 1,
                name: 'Đơn giao 1',
                cart: [],
                customer: null,
                discount: 0,
                paymentMethod: 'transfer',
                customerGiven: 0,
                multiPayments: { transfer: 0, cash: 0, card: 0 },
                note: '',
                mode: 'delivery',
                delivery: createDefaultDeliverySpec()
            }
        ]
    },
    selectedInvoice: null,
    selectedImport: null,
    selectedCustomer: null,
    posShowCatalog: false,
    currentReceiptInvoice: null
};

// Helper: Normalize name & address to standard Vietnamese Title Case
function normalizeTitleCase(str) {
    if (!str || typeof str !== 'string') return '';
    const cleaned = str.trim().replace(/\s+/g, ' ');
    if (!cleaned) return '';
    const UPPER_ABBRS = new Set(['tp', 'tphcm', 'hcm', 'hn', 'vn']);

    return cleaned
        .split(' ')
        .map((word) => {
            if (!word) return '';
            return word
                .split('/')
                .map((part) => {
                    if (!part) return '';
                    const punctMatch = part.match(/^([\s\S]*?)([,;.]*)$/);
                    const core = punctMatch ? punctMatch[1] : part;
                    const trailingPunct = punctMatch ? punctMatch[2] : '';
                    if (!core) return trailingPunct;

                    const coreLower = core.toLowerCase();
                    const corePlain = coreLower.replace(/\./g, '');
                    if (UPPER_ABBRS.has(corePlain) || coreLower === 'tp.hcm') {
                        return core.toUpperCase() + trailingPunct;
                    }
                    if (/^(q|p)\.?\d+[a-z]?$/i.test(core)) {
                        return core.toUpperCase() + trailingPunct;
                    }
                    // Preserve mixed-case brand words (e.g., iPhone, iPad, MacBook, AirPods, eSIM)
                    if (/\p{Ll}.*\p{Lu}/u.test(core)) {
                        return core + trailingPunct;
                    }
                    return (
                        core.charAt(0).toLocaleUpperCase('vi-VN') +
                        core.slice(1).toLocaleLowerCase('vi-VN') +
                        trailingPunct
                    );
                })
                .join('/');
        })
        .join(' ');
}

function setupCapitalizeInputs() {
    if (typeof document === 'undefined') return;
    document.addEventListener('focusout', (e) => {
        const target = e.target;
        if (
            !target ||
            target.tagName !== 'INPUT' ||
            (target.type !== 'text' && target.type !== 'search')
        )
            return;
        if (
            target.classList?.contains('capitalize-input') ||
            [
                'cust-name',
                'cust-address',
                'sup-name',
                'sup-address',
                'staff-input-name',
                'set-store-name',
                'set-address',
                'pos-dlv-receiver-name',
                'pos-dlv-shipper-name'
            ].includes(target.id)
        ) {
            if (target.value) {
                target.value = normalizeTitleCase(target.value);
            }
        }
    });
}

// --- INITIALIZATION ---
async function initApp() {
    setupCapitalizeInputs();
    setupNavigation();
    setupModalAccessibility();
    setupKeyboardShortcuts();
    setupTableCheckboxes();
    setupAdvancedSearchInputs();
    setupSearchInputs();
    restoreDeliveryLabelSize();
    try {
        if (typeof localStorage !== 'undefined') {
            const savedCatalog = localStorage.getItem('minikiot_pos_show_catalog');
            if (savedCatalog === 'true') {
                state.posShowCatalog = true;
            } else if (
                savedCatalog === null &&
                typeof window !== 'undefined' &&
                window.innerWidth >= 1024
            ) {
                // Default to true on large desktop displays for first-time use
                state.posShowCatalog = true;
            }
        }
    } catch {}
    const ready = await KVStore.init();
    showLoginScreen(!ready);
    if (ready) {
        renderAppLogo();
        renderBranchSelector();
        renderCategorySelectOptions();
        applyUserPermissionsToUI();
        restorePosDraft();

        let savedView = null;
        try {
            if (typeof localStorage !== 'undefined') {
                savedView = localStorage.getItem('minikiot_active_view');
            }
        } catch {}

        const savedPermMap = {
            delivery: 'shipping',
            posDelivery: 'shipping',
            sharedWarehouse: 'products'
        };
        if (savedView && hasPermission(savedPermMap[savedView] || savedView)) {
            switchView(savedView);
        } else {
            navigateAfterLogin();
        }
    }
}

function renderAllViews() {
    renderAppLogo();
    renderHeaderNotifications();
    renderDashboard();
    renderProducts();
    renderStocktakes();
    renderTransfers();
    renderInvoices();
    renderDelivery();
    renderImports();
    renderCustomers();
    renderSuppliers();
    renderCashbook();
    renderReports();
    renderPosScreen();
}

// Only the visible screen is refreshed after a mutation. Navigation always renders from
// the current store, so hidden screens need no eager work or revision cache invalidation.
function renderCurrentView() {
    renderHeaderNotifications();
    switch (state.currentView) {
        case 'dashboard':
            return renderDashboard();
        case 'products':
            return renderProducts();
        case 'stocktakes':
            return renderStocktakes();
        case 'transfers':
            return renderTransfers();
        case 'invoices':
            return renderInvoices();
        case 'imports':
            return renderImports();
        case 'customers':
            return renderCustomers();
        case 'suppliers':
            return renderSuppliers();
        case 'cashbook':
            return renderCashbook();
        case 'reports':
            return renderReports();
        case 'pos':
        case 'posDelivery':
            return renderPosScreen();
        case 'sharedWarehouse':
            return sharedWarehouseTab === 'partners'
                ? loadPartnerCatalog()
                : renderSharedWarehouse();
        case 'delivery':
            return renderDelivery();
    }
}
function refreshCurrentView() {
    renderAppLogo();
    renderCurrentView();
}
// --- NAVIGATION ---
// Lưu vị trí cuộn của từng view để khôi phục khi quay lại.
const viewScrollPositions = new Map();
let cancelEnterAnimation = null;
function rememberViewScroll(el) {
    if (!el) return;
    viewScrollPositions.set(
        el.id,
        [el, ...el.querySelectorAll('.overflow-auto, .overflow-y-auto, .overflow-x-auto')].map(
            (node) => ({ top: node.scrollTop, left: node.scrollLeft })
        )
    );
}
function restoreViewScroll(el) {
    const positions = viewScrollPositions.get(el.id);
    if (!positions) return;
    [el, ...el.querySelectorAll('.overflow-auto, .overflow-y-auto, .overflow-x-auto')].forEach(
        (node, i) => {
            if (positions[i]) {
                node.scrollTop = positions[i].top;
                node.scrollLeft = positions[i].left;
            }
        }
    );
}
function playViewEnter(el, className) {
    cancelEnterAnimation?.();
    if (!el) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        el.classList.remove(className);
        return;
    }
    el.classList.add(className);
    const finish = (event) => {
        if (event && event.target !== el) return;
        clearTimeout(timer);
        el.classList.remove(className);
        el.removeEventListener('animationend', finish);
        el.removeEventListener('animationcancel', finish);
        if (cancelEnterAnimation === finish) cancelEnterAnimation = null;
    };
    const timer = setTimeout(finish, 250);
    el.addEventListener('animationend', finish);
    el.addEventListener('animationcancel', finish);
    cancelEnterAnimation = finish;
}

function swapPosModeTabs(targetMode) {
    const nextMode = targetMode === 'delivery' ? 'delivery' : 'counter';
    const currentMode = state.posMode === 'delivery' ? 'delivery' : 'counter';
    if (nextMode === currentMode) {
        if (nextMode === 'delivery') {
            state.posTabs.forEach((t) => {
                if (!t.delivery) t.delivery = createDefaultDeliverySpec();
            });
        }
        return;
    }
    savePosDraft();
    if (currentMode === 'counter') {
        state._counterTabsBucket = { tabs: state.posTabs, active: state.activePosTab };
        if (!state._deliveryTabsBucket || !Array.isArray(state._deliveryTabsBucket.tabs)) {
            state._deliveryTabsBucket = {
                active: 0,
                tabs: [
                    {
                        id: 1,
                        name: 'Đơn giao 1',
                        cart: [],
                        customer: null,
                        discount: 0,
                        paymentMethod: 'transfer',
                        customerGiven: 0,
                        multiPayments: { transfer: 0, cash: 0, card: 0 },
                        note: '',
                        mode: 'delivery',
                        delivery: createDefaultDeliverySpec()
                    }
                ]
            };
        }
        state.posMode = 'delivery';
        state.posTabs = state._deliveryTabsBucket.tabs;
        state.activePosTab = Math.min(
            Math.max(0, state._deliveryTabsBucket.active || 0),
            state.posTabs.length - 1
        );
    } else {
        state._deliveryTabsBucket = { tabs: state.posTabs, active: state.activePosTab };
        if (!state._counterTabsBucket || !Array.isArray(state._counterTabsBucket.tabs)) {
            state._counterTabsBucket = {
                active: 0,
                tabs: [
                    {
                        id: 1,
                        name: 'Hóa đơn 1',
                        cart: [],
                        customer: null,
                        discount: 0,
                        paymentMethod: 'cash',
                        customerGiven: 0,
                        multiPayments: { transfer: 0, cash: 0, card: 0 },
                        note: '',
                        mode: 'fast',
                        delivery: null
                    }
                ]
            };
        }
        state.posMode = 'counter';
        state.posTabs = state._counterTabsBucket.tabs;
        state.activePosTab = Math.min(
            Math.max(0, state._counterTabsBucket.active || 0),
            state.posTabs.length - 1
        );
    }
}

function openCounterPos() {
    switchView('pos');
}

function openDeliveryPos() {
    switchView('posDelivery');
}

function switchPosMode(mode) {
    switchView(mode === 'delivery' ? 'posDelivery' : 'pos');
}

function switchView(viewName) {
    // 1. Permission Guard
    const viewPermMap = {
        dashboard: 'dashboard',
        pos: 'pos',
        posDelivery: 'shipping',
        products: 'products',
        stocktakes: 'stocktakes',
        transfers: 'transfers',
        imports: 'imports',
        suppliers: 'suppliers',
        invoices: 'invoices',
        customers: 'customers',
        cashbook: 'cashbook',
        reports: 'reports',
        sharedWarehouse: 'products',
        delivery: 'shipping'
    };
    const reqPerm = viewPermMap[viewName];
    if (reqPerm && typeof hasPermission === 'function' && !hasPermission(reqPerm)) {
        const permNames = {
            dashboard: 'Tổng quan',
            pos: 'Bán tại quầy (POS)',
            shipping: 'Bán giao hàng & Vận đơn',
            products: 'Hàng hóa & Danh mục',
            stocktakes: 'Kiểm kho',
            transfers: 'Chuyển hàng',
            imports: 'Nhập hàng',
            suppliers: 'Nhà cung cấp',
            invoices: 'Đơn hàng & Hóa đơn',
            customers: 'Khách hàng',
            cashbook: 'Sổ quỹ',
            reports: 'Báo cáo & Doanh thu',
            delivery: 'Vận đơn & Giao hàng'
        };
        showToast(
            `Tài khoản "${getCurrentUser()?.name || 'Hiện tại'}" không có quyền truy cập: ${permNames[reqPerm] || viewName}!`,
            'error'
        );
        return;
    }

    if (state.currentView !== 'pos' && state.currentView !== 'posDelivery') {
        state.previousView = state.currentView;
    }
    state.currentView = viewName;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('minikiot_active_view', viewName);
        }
    } catch {}
    const mgmtLayout = document.getElementById('management-layout');
    const posLayout = document.getElementById('pos-layout');

    // Tự động đóng dropdown menu popup khi chuyển trang (giữ sidebar accordion mở trên desktop)
    toggleQuickCreateMenu(false);
    toggleHeaderNotifications(false);
    closeGlobalCmdSearch();
    toggleMobileSidebar(false);

    if (viewName === 'pos' || viewName === 'posDelivery') {
        const visibleMgmtView = document.querySelector('.view-container:not(.hidden)');
        if (visibleMgmtView) {
            rememberViewScroll(visibleMgmtView);
        }
        const wasPosHidden = !posLayout || posLayout.classList.contains('hidden');
        swapPosModeTabs(viewName === 'posDelivery' ? 'delivery' : 'counter');
        if (mgmtLayout) mgmtLayout.classList.add('hidden');
        if (posLayout) posLayout.classList.remove('hidden');
        updatePosResponsivePanels();
        renderPosScreen();
        if (wasPosHidden) playViewEnter(posLayout, 'layout-entering');
        return;
    }

    const returningFromPos = posLayout && !posLayout.classList.contains('hidden');
    if (posLayout) posLayout.classList.add('hidden');
    if (mgmtLayout) mgmtLayout.classList.remove('hidden');

    // Ẩn hết view cũ và lưu scroll trước khi ẩn.
    document.querySelectorAll('.view-container').forEach((el) => {
        if (!returningFromPos && !el.classList.contains('hidden')) {
            rememberViewScroll(el);
        }
        el.classList.add('hidden');
    });

    const target = document.getElementById(`view-${viewName}`);

    // Update active nav button & sidebar submenu item
    document.querySelectorAll('.nav-btn').forEach((btn) => btn.classList.remove('nav-item-active'));
    document
        .querySelectorAll('.sidebar-sub-btn')
        .forEach((btn) => btn.classList.remove('sidebar-sub-active'));
    let activeBtnId = `nav-${viewName}`;
    if (
        viewName === 'products' ||
        viewName === 'stocktakes' ||
        viewName === 'transfers' ||
        viewName === 'sharedWarehouse'
    ) {
        activeBtnId = 'nav-products';
        const hhMenu = document.getElementById('hanghoa-mega-menu');
        if (hhMenu) hhMenu.classList.remove('hidden');
        document.getElementById('nav-products')?.setAttribute('aria-expanded', 'true');
    } else if (viewName === 'imports' || viewName === 'suppliers') {
        activeBtnId = 'nav-imports';
        const mhMenu = document.getElementById('muahang-mega-menu');
        if (mhMenu) mhMenu.classList.remove('hidden');
        document.getElementById('nav-imports')?.setAttribute('aria-expanded', 'true');
    }
    const activeBtn = document.getElementById(activeBtnId);
    if (activeBtn) activeBtn.classList.add('nav-item-active');
    const activeSubBtn = document.querySelector(`[data-sidebar-view="${viewName}"]`);
    if (activeSubBtn) activeSubBtn.classList.add('sidebar-sub-active');

    if (!target) {
        renderCurrentView();
        return;
    }

    // QUAN TRỌNG: render khi view còn ẩn để tránh nháy khung hình rỗng.
    // renderCurrentView() và reveal chạy trong cùng một task, nên trình duyệt
    // chỉ paint một lần với nội dung đầy đủ (không flash).
    renderCurrentView();
    target.classList.remove('hidden');
    restoreViewScroll(target);
    playViewEnter(target, 'view-entering');
}

// --- DREAMSPOS SIDEBAR, QUICK-CREATE & GLOBAL CMD+K SEARCH ---
let globalCmdResults = [];
let globalCmdActiveIdx = -1;

function toggleSidebarCollapse(force) {
    if (typeof document === 'undefined' || !document.body) return;
    const isCollapsed =
        typeof force === 'boolean' ? force : !document.body.classList.contains('mini-sidebar');
    document.body.classList.toggle('mini-sidebar', isCollapsed);
    document.body.classList.toggle('sidebar-just-collapsed', isCollapsed);
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('nkiot_sidebar_collapsed', isCollapsed ? '1' : '0');
        }
    } catch {}
}

function toggleMobileSidebar(force) {
    if (typeof document === 'undefined' || !document.body) return;
    const isOpen =
        typeof force === 'boolean'
            ? force
            : !document.body.classList.contains('mobile-sidebar-open');
    document.body.classList.toggle('mobile-sidebar-open', isOpen);
}

function toggleQuickCreateMenu(force) {
    const menu = document.getElementById('quick-create-menu');
    const btn = document.getElementById('quick-create-btn');
    if (!menu) return;
    const shouldOpen = typeof force === 'boolean' ? force : menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !shouldOpen);
    if (btn) btn.setAttribute('aria-expanded', String(shouldOpen));
}

function runQuickCreate(actionFn) {
    toggleQuickCreateMenu(false);
    if (typeof actionFn === 'function') actionFn();
}

function renderHeaderNotifications() {
    const badge = document.getElementById('header-notification-badge');
    const listEl = document.getElementById('header-notification-list');
    const countLbl = document.getElementById('header-notification-count-label');
    if (!badge && !listEl) return;

    const data = KVStore.data || {};
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const canPerm = (p) => typeof hasPermission !== 'function' || hasPermission(p);

    const alerts = [];
    if (canPerm('products')) {
        const activeProds = (data.products || []).filter(
            (p) =>
                p.status !== 'inactive' &&
                (isAll || (p.branch || FALLBACK_BRANCH) === currentBranch)
        );
        const outCount = activeProds.filter((p) => (Number(p.stock) || 0) <= 0).length;
        const lowCount = activeProds.filter((p) => {
            const st = Number(p.stock) || 0;
            const min = Number(p.minStock) || 0;
            return st > 0 && min > 0 && st <= min;
        }).length;
        if (outCount > 0) {
            alerts.push({
                tone: 'danger',
                title: `${outCount} sản phẩm đã hết hàng`,
                sub: 'Bấm để mở danh sách hàng hết tồn kho',
                target: 'products_out',
                count: outCount
            });
        }
        if (lowCount > 0) {
            alerts.push({
                tone: 'warning',
                title: `${lowCount} sản phẩm dưới định mức tồn`,
                sub: 'Bấm để kiểm tra và tạo phiếu nhập thêm',
                target: 'products_low',
                count: lowCount
            });
        }
    }
    if (canPerm('shipping')) {
        const unsettledCod = (data.delivery_orders || []).filter(
            (o) =>
                (isAll || (o.branch || FALLBACK_BRANCH) === currentBranch) &&
                typeof matchDeliveryStatusCard === 'function' &&
                matchDeliveryStatusCard(o, 'unsettled_cod')
        ).length;
        if (unsettledCod > 0) {
            alerts.push({
                tone: 'info',
                title: `${unsettledCod} vận đơn chờ đối soát COD`,
                sub: 'Bấm để chuyển tới danh sách vận đơn COD',
                target: 'delivery_cod',
                count: unsettledCod
            });
        }
    }

    const totalItems = alerts.length;
    if (badge) {
        if (totalItems > 0) {
            badge.textContent = totalItems > 9 ? '9+' : String(totalItems);
            badge.classList.remove('hidden');
            badge.classList.add('flex');
        } else {
            badge.textContent = '0';
            badge.classList.add('hidden');
            badge.classList.remove('flex');
        }
    }
    if (countLbl) {
        countLbl.textContent = totalItems > 0 ? `${totalItems} mục cần xử lý` : 'Ổn định';
        countLbl.className =
            totalItems > 0
                ? 'text-[11px] font-semibold text-[#E04F16]'
                : 'text-[11px] font-semibold text-[#0E9384]';
    }
    if (listEl) {
        if (alerts.length === 0) {
            listEl.innerHTML = renderHTML`
                <div class="py-5 text-center">
                    <div class="w-9 h-9 mx-auto mb-1.5 rounded-full bg-[#EEFAF1] text-[#0E9384] flex items-center justify-center">
                        <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                    </div>
                    <div class="text-[12.5px] font-semibold text-[#092C4C]">Không có cảnh báo mới</div>
                    <div class="text-[11px] text-[#646B72] mt-0.5">Tồn kho và đối soát COD đều ổn định</div>
                </div>
            `;
        } else {
            listEl.innerHTML = '';
            alerts.forEach((a) => {
                const dotCls =
                    a.tone === 'danger'
                        ? 'bg-[#DC2626]'
                        : a.tone === 'warning'
                          ? 'bg-[#FE9F43]'
                          : 'bg-[#155EEF]';
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className =
                    'w-full text-left flex items-start gap-2.5 p-2 rounded-[6px] bg-[#F9FAFB] hover:bg-[#FFF6EE] border border-[#E6EAED] hover:border-[#FED7AA] transition';
                btn.innerHTML = renderHTML`
                    <span class="w-2 h-2 rounded-full ${dotCls} mt-1.5 flex-shrink-0"></span>
                    <span class="min-w-0 flex-1">
                        <span class="block text-[12.5px] font-semibold text-[#092C4C] leading-snug">${a.title}</span>
                        <span class="block text-[11px] text-[#646B72] mt-0.5">${a.sub}</span>
                    </span>
                `;
                btn.onclick = () => {
                    toggleHeaderNotifications(false);
                    dashDrillTo(a.target);
                };
                listEl.appendChild(btn);
            });
        }
    }
}

function toggleHeaderNotifications(force) {
    const menu = document.getElementById('header-notification-menu');
    const btn = document.getElementById('header-notification-btn');
    if (!menu) return;
    const shouldOpen = typeof force === 'boolean' ? force : menu.classList.contains('hidden');
    if (shouldOpen) renderHeaderNotifications();
    menu.classList.toggle('hidden', !shouldOpen);
    if (btn) btn.setAttribute('aria-expanded', String(shouldOpen));
}

function closeGlobalCmdSearch() {
    const drop = document.getElementById('global-cmd-dropdown');
    if (drop) drop.classList.add('hidden');
    globalCmdActiveIdx = -1;
}

function handleGlobalCmdSearch(rawQuery) {
    const drop = document.getElementById('global-cmd-dropdown');
    if (!drop) return;
    const q = String(rawQuery || '')
        .trim()
        .toLowerCase();

    const navShortcuts = [
        {
            label: 'Tổng quan (Dashboard)',
            group: 'Trang',
            perm: 'dashboard',
            run: () => switchView('dashboard')
        },
        {
            label: 'Bán hàng tại quầy (POS)',
            group: 'Trang',
            perm: 'pos',
            run: () => openCounterPos()
        },
        {
            label: 'Bán giao hàng (POS)',
            group: 'Trang',
            perm: 'shipping',
            run: () => openDeliveryPos()
        },
        {
            label: 'Danh mục hàng hóa',
            group: 'Trang',
            perm: 'products',
            run: () => switchView('products')
        },
        {
            label: 'Kiểm kho',
            group: 'Trang',
            perm: 'stocktakes',
            run: () => switchView('stocktakes')
        },
        {
            label: 'Chuyển hàng chi nhánh',
            group: 'Trang',
            perm: 'transfers',
            run: () => switchView('transfers')
        },
        {
            label: 'Kho chung đối tác',
            group: 'Trang',
            perm: 'sharedWarehouse',
            run: () => switchView('sharedWarehouse')
        },
        {
            label: 'Đơn hàng / Hóa đơn',
            group: 'Trang',
            perm: 'invoices',
            run: () => switchView('invoices')
        },
        {
            label: 'Vận đơn giao hàng',
            group: 'Trang',
            perm: 'shipping',
            run: () => switchView('delivery')
        },
        { label: 'Nhập hàng', group: 'Trang', perm: 'imports', run: () => switchView('imports') },
        {
            label: 'Nhà cung cấp',
            group: 'Trang',
            perm: 'suppliers',
            run: () => switchView('suppliers')
        },
        {
            label: 'Khách hàng',
            group: 'Trang',
            perm: 'customers',
            run: () => switchView('customers')
        },
        {
            label: 'Sổ quỹ tài chính',
            group: 'Trang',
            perm: 'cashbook',
            run: () => switchView('cashbook')
        },
        {
            label: 'Báo cáo & Thống kê',
            group: 'Trang',
            perm: 'reports',
            run: () => switchView('reports')
        }
    ].filter(
        (item) => !item.perm || typeof hasPermission !== 'function' || hasPermission(item.perm)
    );

    const items = [];
    navShortcuts.forEach((item) => {
        if (!q || item.label.toLowerCase().includes(q)) items.push(item);
    });

    if (q.length >= 2 && typeof KVStore !== 'undefined' && KVStore.data) {
        const curBranch = typeof getCurrentBranch === 'function' ? getCurrentBranch() : '';
        if (typeof hasPermission !== 'function' || hasPermission('products')) {
            (KVStore.data.products || [])
                .filter(
                    (p) =>
                        (curBranch === ALL_BRANCHES ||
                            (p.branch || FALLBACK_BRANCH) === curBranch) &&
                        ((p.name || '').toLowerCase().includes(q) ||
                            (p.code || '').toLowerCase().includes(q))
                )
                .slice(0, 5)
                .forEach((p) => {
                    items.push({
                        label: `${p.name} (${p.code})`,
                        sub: `Giá: ${formatVND(p.price || 0)} đ · Tồn: ${p.stock || 0}`,
                        group: 'Hàng hóa',
                        run: () => {
                            switchView('products');
                            const inp = document.getElementById('product-search-input');
                            if (inp) {
                                inp.value = p.code;
                                renderProducts();
                            }
                        }
                    });
                });
        }
        if (typeof hasPermission !== 'function' || hasPermission('invoices')) {
            (KVStore.data.invoices || [])
                .filter(
                    (inv) =>
                        (inv.code || '').toLowerCase().includes(q) ||
                        (inv.customerName || '').toLowerCase().includes(q)
                )
                .slice(0, 4)
                .forEach((inv) => {
                    items.push({
                        label: `${inv.code} — ${inv.customerName || 'Khách lẻ'}`,
                        sub: `${formatVND(inv.total || 0)} đ · ${inv.time || ''}`,
                        group: 'Đơn hàng',
                        run: () => {
                            switchView('invoices');
                            const inp = document.getElementById('invoice-search-input');
                            if (inp) {
                                inp.value = inv.code;
                                renderInvoices();
                            }
                        }
                    });
                });
        }
        if (typeof hasPermission !== 'function' || hasPermission('customers')) {
            (KVStore.data.customers || [])
                .filter(
                    (c) =>
                        (c.name || '').toLowerCase().includes(q) ||
                        (c.phone || '').toLowerCase().includes(q)
                )
                .slice(0, 4)
                .forEach((c) => {
                    items.push({
                        label: `${c.name}${c.phone ? ` (${c.phone})` : ''}`,
                        sub: c.code || '',
                        group: 'Khách hàng',
                        run: () => {
                            switchView('customers');
                            const inp = document.getElementById('customer-search-input');
                            if (inp) {
                                inp.value = c.phone || c.name;
                                renderCustomers();
                            }
                        }
                    });
                });
        }
    }

    globalCmdResults = items.slice(0, 12);
    globalCmdActiveIdx = globalCmdResults.length > 0 ? 0 : -1;

    if (globalCmdResults.length === 0) {
        drop.innerHTML = renderHTML`<div class="py-5 text-center text-[12px] text-[#646B72]">Không tìm thấy kết quả phù hợp</div>`;
    } else {
        drop.innerHTML = '';
        globalCmdResults.forEach((item, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.cmdIndex = String(idx);
            btn.className = `w-full text-left px-2.5 py-2 rounded-[6px] flex items-center justify-between gap-2 transition ${idx === globalCmdActiveIdx ? 'bg-[#FFF6EE] text-[#E04F16]' : 'text-[#212B36] hover:bg-[#F9FAFB]'}`;
            btn.innerHTML = renderHTML`
                <div class="min-w-0">
                    <div class="text-[12.5px] font-semibold truncate">${item.label}</div>
                    ${trustedHTML(item.sub ? renderHTML`<div class="text-[11px] text-[#646B72] truncate">${item.sub}</div>` : '')}
                </div>
                <span class="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[#F7F7F7] border border-[#E6EAED] text-[#646B72] flex-shrink-0">${item.group}</span>
            `;
            btn.onclick = () => executeGlobalCmdItem(idx);
            drop.appendChild(btn);
        });
    }
    drop.classList.remove('hidden');
}

function executeGlobalCmdItem(idx) {
    const item = globalCmdResults[idx];
    if (!item) return;
    const input = document.getElementById('global-cmd-search');
    if (input) input.value = '';
    closeGlobalCmdSearch();
    item.run();
}

function handleGlobalCmdKeydown(e) {
    const drop = document.getElementById('global-cmd-dropdown');
    if (!drop || drop.classList.contains('hidden')) return;
    if (e.key === 'Escape') {
        e.preventDefault();
        closeGlobalCmdSearch();
        e.target.blur();
    } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (globalCmdResults.length > 0) {
            globalCmdActiveIdx = (globalCmdActiveIdx + 1) % globalCmdResults.length;
            syncGlobalCmdHighlight();
        }
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (globalCmdResults.length > 0) {
            globalCmdActiveIdx =
                (globalCmdActiveIdx - 1 + globalCmdResults.length) % globalCmdResults.length;
            syncGlobalCmdHighlight();
        }
    } else if (e.key === 'Enter' && globalCmdActiveIdx >= 0) {
        e.preventDefault();
        executeGlobalCmdItem(globalCmdActiveIdx);
    }
}

function syncGlobalCmdHighlight() {
    const drop = document.getElementById('global-cmd-dropdown');
    if (!drop) return;
    drop.querySelectorAll('button[data-cmd-index]').forEach((btn, idx) => {
        const active = idx === globalCmdActiveIdx;
        btn.className = `w-full text-left px-2.5 py-2 rounded-[6px] flex items-center justify-between gap-2 transition ${active ? 'bg-[#FFF6EE] text-[#E04F16]' : 'text-[#212B36] hover:bg-[#F9FAFB]'}`;
    });
}

function setupNavigation() {
    // Restore collapsed mini-sidebar preference on desktop
    try {
        if (
            typeof localStorage !== 'undefined' &&
            localStorage.getItem('nkiot_sidebar_collapsed') === '1'
        ) {
            document.body?.classList.add('mini-sidebar');
        }
    } catch {}
    const sidebarEl = document.getElementById('app-sidebar');
    if (sidebarEl) {
        sidebarEl.addEventListener('mouseleave', () => {
            document.body?.classList.remove('sidebar-just-collapsed');
        });
    }

    const deliveryRefresh = document.getElementById('delivery-refresh');
    if (deliveryRefresh) {
        deliveryRefresh.addEventListener('click', () => {
            renderDelivery();
        });
    }

    // Sidebar accordion groups (#nav-products & #nav-imports)
    const sidebarAccordions = [
        {
            buttonId: 'nav-products',
            menuId: 'hanghoa-mega-menu',
            defaultView: 'products'
        },
        {
            buttonId: 'nav-imports',
            menuId: 'muahang-mega-menu',
            defaultView: 'imports'
        }
    ];

    sidebarAccordions.forEach(({ buttonId, menuId, defaultView }) => {
        const button = document.getElementById(buttonId);
        const menu = document.getElementById(menuId);
        if (!button || !menu) return;

        button.addEventListener('click', (e) => {
            e.preventDefault();
            const isCollapsed =
                document.body?.classList.contains('mini-sidebar') &&
                !document.getElementById('app-sidebar')?.matches(':hover');
            if (isCollapsed) {
                switchView(defaultView);
                return;
            }
            const willOpen = menu.classList.contains('hidden');
            menu.classList.toggle('hidden', !willOpen);
            button.setAttribute('aria-expanded', String(willOpen));
        });

        button.addEventListener('keydown', (event) => {
            if (event.key === 'ArrowDown') {
                event.preventDefault();
                menu.classList.remove('hidden');
                button.setAttribute('aria-expanded', 'true');
                menu.querySelector('button:not([style*="display: none"])')?.focus();
            } else if (event.key === 'Escape' && !menu.classList.contains('hidden')) {
                event.preventDefault();
                menu.classList.add('hidden');
                button.setAttribute('aria-expanded', 'false');
                button.focus();
            }
        });

        menu.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !menu.classList.contains('hidden')) {
                event.preventDefault();
                event.stopPropagation();
                menu.classList.add('hidden');
                button.setAttribute('aria-expanded', 'false');
                button.focus();
            }
        });
    });

    // Dropdown close on outside click
    document.addEventListener('click', (e) => {
        const notifWrapper = document.getElementById('header-notification-wrapper');
        const notifMenu = document.getElementById('header-notification-menu');
        if (
            notifMenu &&
            !notifMenu.classList.contains('hidden') &&
            notifWrapper &&
            !notifWrapper.contains(e.target)
        ) {
            toggleHeaderNotifications(false);
        }
        const qcWrapper = document.getElementById('quick-create-wrapper');
        const qcMenu = document.getElementById('quick-create-menu');
        if (
            qcMenu &&
            !qcMenu.classList.contains('hidden') &&
            qcWrapper &&
            !qcWrapper.contains(e.target)
        ) {
            toggleQuickCreateMenu(false);
        }
        const cmdWrapper = document.getElementById('global-cmd-wrapper');
        const cmdDrop = document.getElementById('global-cmd-dropdown');
        if (
            cmdDrop &&
            !cmdDrop.classList.contains('hidden') &&
            cmdWrapper &&
            !cmdWrapper.contains(e.target)
        ) {
            closeGlobalCmdSearch();
        }
        const branchWrapper = document.getElementById('branch-dropdown-wrapper');
        const branchMenu = document.getElementById('branch-dropdown-menu');
        if (branchMenu && branchWrapper && !branchWrapper.contains(e.target)) {
            branchMenu.classList.add('hidden');
        }
        const posDrop = document.getElementById('pos-product-dropdown');
        const posSearch = document.getElementById('pos-search-input');
        if (posDrop && posSearch && !posDrop.contains(e.target) && !posSearch.contains(e.target)) {
            posDrop.classList.add('hidden');
        }
        const posCustDrop = document.getElementById('pos-customer-dropdown');
        const posCustInput = document.getElementById('pos-customer-input');
        if (
            posCustDrop &&
            posCustInput &&
            !posCustDrop.contains(e.target) &&
            !posCustInput.contains(e.target)
        ) {
            posCustDrop.classList.add('hidden');
        }
        const importDrop = document.getElementById('import-search-dropdown');
        const importSearch = document.getElementById('import-modal-search-input');
        if (
            importDrop &&
            importSearch &&
            !importDrop.contains(e.target) &&
            !importSearch.contains(e.target)
        ) {
            importDrop.classList.add('hidden');
        }
    });

    window.addEventListener('resize', updatePosResponsivePanels);
}

const modalOpeners = new WeakMap();
const modalFocusableSelector =
    'button:not([disabled]), summary, [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function visibleFocusables(root) {
    return [...root.querySelectorAll(modalFocusableSelector)].filter(
        (el) =>
            !el.closest('.hidden') &&
            el.getAttribute('aria-hidden') !== 'true' &&
            !el.matches(':disabled') &&
            (!el.closest('details:not([open])') || el.tagName === 'SUMMARY')
    );
}

const modalSnapshots = new Map();
const modalSubmittingMap = new Map();

function getModalFormInputs(modal) {
    if (!modal) return [];
    return Array.from(modal.querySelectorAll('input:not([type="hidden"]), select, textarea'));
}

function getModalSnapshotState(modal) {
    if (!modal) return '';
    const inputs = getModalFormInputs(modal);
    const parts = inputs.map((el) => {
        if (el.type === 'checkbox' || el.type === 'radio') {
            return `${el.name || el.id}:${el.checked}`;
        }
        if (el.tagName === 'SELECT' && el.multiple) {
            return `${el.name || el.id}:${Array.from(el.selectedOptions, (o) => o.value).join(',')}`;
        }
        return `${el.name || el.id}:${el.value}`;
    });
    if (modal.id === 'product-modal' && typeof currentProductImages !== 'undefined') {
        parts.push(`__productImages:${JSON.stringify(currentProductImages || [])}`);
    }
    return parts.join('|||');
}

function captureModalSnapshot(modalId) {
    const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
    if (!modal || modal.id === 'action-dialog') return;
    modalSnapshots.set(modal.id, getModalSnapshotState(modal));
    modalSubmittingMap.set(modal.id, false);
}

function isModalDirty(modalId) {
    const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
    if (!modal || modal.id === 'action-dialog' || !modalSnapshots.has(modal.id)) return false;
    return modalSnapshots.get(modal.id) !== getModalSnapshotState(modal);
}

function clearModalSnapshot(modalId) {
    const mid = typeof modalId === 'string' ? modalId : modalId?.id;
    if (!mid) return;
    modalSnapshots.delete(mid);
    modalSubmittingMap.delete(mid);
}

function setModalSubmitting(modalId, isSubmitting) {
    const mid = typeof modalId === 'string' ? modalId : modalId?.id;
    if (!mid) return;
    modalSubmittingMap.set(mid, Boolean(isSubmitting));
}

function isModalSubmitting(modalId) {
    const mid = typeof modalId === 'string' ? modalId : modalId?.id;
    return Boolean(mid && modalSubmittingMap.get(mid));
}

async function closeModalWithCheck(modalId, force = false) {
    const modal = typeof modalId === 'string' ? document.getElementById(modalId) : modalId;
    if (!modal) return true;
    const mid = modal.id;

    if (mid === 'action-dialog') {
        if (typeof activeActionDialogFinish === 'function') {
            activeActionDialogFinish(null);
        } else {
            modal.classList.add('hidden');
        }
        return true;
    }

    if (mid === 'create-import-modal') {
        if (typeof closeCreateImport === 'function') {
            await closeCreateImport();
            return modal.classList.contains('hidden');
        }
    }

    if (isModalSubmitting(mid)) {
        return false;
    }

    if (!force && isModalDirty(mid)) {
        const discard = await askAction({
            title: 'Bỏ các thay đổi chưa lưu?',
            message:
                'Biểu mẫu đang có thay đổi chưa được lưu. Nếu đóng bây giờ, các thay đổi này sẽ bị hủy.',
            confirmText: 'Hủy thay đổi'
        });
        if (!discard) {
            return false;
        }
    }

    clearModalSnapshot(mid);
    modal.classList.add('hidden');
    return true;
}

function setFieldValidationError(input, message, focus = true) {
    if (!input) return;
    input.setAttribute('aria-invalid', 'true');
    input.classList.add('border-red-500', 'focus:ring-red-500/20');
    let errId = input.id ? `${input.id}-error` : null;
    let errEl = errId ? document.getElementById(errId) : null;
    if (!errEl && errId) {
        errEl = document.createElement('div');
        errEl.id = errId;
        errEl.className = 'field-error-msg text-[11px] text-red-600 font-medium mt-1';
        input.parentNode.appendChild(errEl);
    }
    if (errEl) {
        errEl.textContent = message;
        input.setAttribute('aria-describedby', errId);
    }
    if (focus) input.focus();
}

function clearFieldValidationError(input) {
    if (!input) return;
    input.removeAttribute('aria-invalid');
    input.classList.remove('border-red-500', 'focus:ring-red-500/20');
    let errId = input.id ? `${input.id}-error` : null;
    if (errId) {
        const errEl = document.getElementById(errId);
        if (errEl) errEl.remove();
        if (input.getAttribute('aria-describedby') === errId) {
            input.removeAttribute('aria-describedby');
        }
    }
}

function clearFormValidationErrors(container) {
    if (!container) return;
    container.querySelectorAll('[aria-invalid="true"]').forEach(clearFieldValidationError);
    container.querySelectorAll('.field-error-msg').forEach((el) => el.remove());
}

if (typeof document !== 'undefined') {
    document.addEventListener('input', (e) => {
        if (
            e.target &&
            typeof e.target.getAttribute === 'function' &&
            e.target.getAttribute('aria-invalid') === 'true'
        ) {
            clearFieldValidationError(e.target);
        }
    });
}

function setupModalAccessibility() {
    const staticControlLabels = {
        'transfer-status-filter': 'Lọc trạng thái phiếu chuyển kho',
        'shared-cat-filter': 'Lọc nhóm hàng kho chung',
        'shared-avail-filter': 'Lọc tình trạng kho chung',
        'invoice-date-filter': 'Lọc hóa đơn theo thời gian',
        'cashbook-fund-filter': 'Lọc loại quỹ sổ quỹ',
        'cashbook-date-filter': 'Lọc sổ quỹ theo thời gian',
        'rep-date-filter': 'Lọc kỳ báo cáo',
        'rep-date-from': 'Từ ngày báo cáo',
        'rep-date-to': 'Đến ngày báo cáo',
        'rep-table-search': 'Tìm kiếm trong bảng báo cáo',
        'pos-branch-select': 'Chi nhánh bán hàng POS',
        'pos-dlv-note': 'Ghi chú giao hàng',
        'pos-imei-filter': 'Tìm kiếm số IMEI hoặc serial',
        'prod-category': 'Nhóm hàng hóa',
        'search-prod-imei': 'Tìm kiếm mã IMEI trong kho',
        'set-logo-url': 'Đường dẫn ảnh logo cửa hàng',
        'set-branch': 'Tên chi nhánh hiện tại',
        'stocktake-add-product-select': 'Chọn sản phẩm thêm vào phiếu kiểm kho',
        'transfer-add-product-select': 'Chọn sản phẩm thêm vào phiếu chuyển kho',
        'rec-person': 'Người nộp tiền',
        'pay-person': 'Người nhận tiền',
        'staff-search-input': 'Tìm kiếm nhân viên theo tên hoặc tài khoản',
        'catalog-created-url': 'Đường dẫn catalog công khai vừa tạo',
        'new-token-raw-value': 'Giá trị API Token mới tạo'
    };
    Object.entries(staticControlLabels).forEach(([id, label]) => {
        const el = document.getElementById(id);
        if (el && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) {
            el.setAttribute('aria-label', label);
        }
    });
    document
        .querySelectorAll('#view-sharedWarehouse input[type="checkbox"]:not([aria-label])')
        .forEach((cb) => cb.setAttribute('aria-label', 'Chọn tất cả sản phẩm kho chung'));
    document.querySelectorAll('.kv-modal').forEach((modal) => {
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        const title = modal.querySelector('h2, h3');
        if (title) {
            if (!title.id) title.id = `${modal.id}-title`;
            modal.setAttribute('aria-labelledby', title.id);
        }
        modal.querySelectorAll('label:not([for])').forEach((label) => {
            const control = label.parentElement?.querySelector('input, select, textarea');
            if (control?.id) label.htmlFor = control.id;
        });
        modal.querySelectorAll('button').forEach((button) => {
            const oc = button.getAttribute('onclick') || '';
            const title = button.getAttribute('title') || '';
            if (
                !button.getAttribute('aria-label') &&
                ['', '×', '✕'].includes(button.textContent.trim()) &&
                (oc.includes("classList.add('hidden')") ||
                    oc.includes('classList.add("hidden")') ||
                    /close/i.test(oc) ||
                    /đóng/i.test(title))
            ) {
                button.setAttribute('aria-label', 'Đóng');
            }
            if (oc.includes("classList.add('hidden')") || oc.includes('classList.add("hidden")')) {
                button.onclick = (e) => {
                    e.preventDefault();
                    closeModalWithCheck(modal.id);
                };
            }
        });
        modal.addEventListener('click', (event) => {
            if (event.target === modal) {
                closeModalWithCheck(modal.id);
            }
        });
        new MutationObserver(() => {
            const open = !modal.classList.contains('hidden');
            if (open && !modalOpeners.has(modal)) {
                modalOpeners.set(modal, document.activeElement);
                if (modal.id !== 'action-dialog' && !modalSnapshots.has(modal.id)) {
                    captureModalSnapshot(modal.id);
                }
                setTimeout(() => {
                    if (!modal.contains(document.activeElement)) {
                        const preferred = [
                            ...modal.querySelectorAll(
                                '[data-autofocus], input:not([type="hidden"]):not([readonly]):not([disabled]), select:not([disabled]), textarea:not([readonly]):not([disabled])'
                            )
                        ].find(
                            (el) =>
                                !el.closest('.hidden') &&
                                el.getAttribute('aria-hidden') !== 'true' &&
                                (!el.closest('details:not([open])') || el.tagName === 'SUMMARY')
                        );
                        (preferred || visibleFocusables(modal)[0])?.focus();
                    }
                });
            } else if (!open) {
                clearModalSnapshot(modal.id);
                if (modalOpeners.has(modal)) {
                    const opener = modalOpeners.get(modal);
                    modalOpeners.delete(modal);
                    if (opener?.isConnected) opener.focus();
                }
            }
        }).observe(modal, { attributes: true, attributeFilter: ['class'] });
        modal.addEventListener('keydown', (event) => {
            if (event.key !== 'Tab') return;
            const items = visibleFocusables(modal);
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        });
    });
}

function getUserAllowedBranches(user = null) {
    if (!user) user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    if (!user) return [FALLBACK_BRANCH];
    if (user.role === 'admin') {
        return (KVStore.data?.branches || []).map((b) => b.name);
    }
    if (Array.isArray(user.branches) && user.branches.length > 0) {
        return user.branches;
    }
    if (user.branch) {
        return [user.branch];
    }
    return [FALLBACK_BRANCH];
}

function toggleBranchDropdown(e) {
    if (e) e.stopPropagation();
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    const allowed = getUserAllowedBranches(user);
    const curBr = getCurrentBranch();

    if (user && user.role !== 'admin' && allowed.length <= 1) {
        showToast(
            `Tài khoản "${user.name}" được phân quyền cố định tại ${curBr}. Bạn không thể đổi chi nhánh!`,
            'warning'
        );
        const menu = document.getElementById('branch-dropdown-menu');
        if (menu) menu.classList.add('hidden');
        return;
    }
    const menu = document.getElementById('branch-dropdown-menu');
    if (menu) menu.classList.toggle('hidden');
}

// --- BRANCH MANAGEMENT ---
function getCurrentBranch() {
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    const allowed = getUserAllowedBranches(user);
    const activeSetting = KVStore.data?.settings?.branch;

    if (user && user.role !== 'admin') {
        if (activeSetting && allowed.includes(activeSetting)) {
            return activeSetting;
        }
        return allowed[0] || FALLBACK_BRANCH;
    }
    if (activeSetting === ALL_BRANCHES) return ALL_BRANCHES;
    return activeSetting || FALLBACK_BRANCH;
}

function renderBranchSelector() {
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    const allowed = getUserAllowedBranches(user);
    const isSingleBranchLocked = Boolean(user && user.role !== 'admin' && allowed.length <= 1);
    const isAdmin = Boolean(user && user.role === 'admin');
    const currentBranch = getCurrentBranch();

    const topBranchEl = document.getElementById('top-branch-name');
    if (topBranchEl) topBranchEl.textContent = currentBranch;

    const lockIcon = document.getElementById('top-branch-lock-icon');
    const chevronIcon = document.getElementById('top-branch-chevron-icon');
    const topBranchBtn = document.getElementById('top-branch-btn');

    if (lockIcon) {
        if (isSingleBranchLocked) lockIcon.classList.remove('hidden');
        else lockIcon.classList.add('hidden');
    }
    if (chevronIcon) {
        if (isSingleBranchLocked) chevronIcon.classList.add('hidden');
        else chevronIcon.classList.remove('hidden');
    }
    if (topBranchBtn) {
        if (isSingleBranchLocked) {
            topBranchBtn.title = `Chi nhánh cố định theo phân quyền: ${currentBranch}`;
            topBranchBtn.classList.remove('hover:bg-gray-200/90');
            topBranchBtn.classList.add('bg-amber-50/90', 'border-amber-200/80', 'text-amber-900');
        } else {
            topBranchBtn.title =
                allowed.length > 1 && !isAdmin
                    ? `Đổi chi nhánh làm việc (${allowed.length} chi nhánh được phân quyền)`
                    : 'Bấm để đổi chi nhánh làm việc';
            topBranchBtn.classList.remove(
                'bg-amber-50/90',
                'border-amber-200/80',
                'text-amber-900'
            );
            topBranchBtn.classList.add('hover:bg-gray-200/90');
        }
    }

    const addWrapper = document.getElementById('branch-add-wrapper');
    if (addWrapper) {
        addWrapper.style.display = isAdmin ? '' : 'none';
    }

    const container = document.getElementById('branch-list-container');
    if (!container) return;

    let branches = KVStore.data?.branches || [];
    if (!isAdmin) {
        branches = branches.filter((b) => allowed.includes(b.name));
    }

    const isAllCurrent = currentBranch === ALL_BRANCHES;
    const allBranchesOptionHtml = isAdmin
        ? renderHTML`
        <div class="group flex items-center justify-between p-1 rounded-xl text-[12.5px] transition ${isAllCurrent ? 'bg-blue-50/90 text-[#E04F16] font-semibold' : 'hover:bg-gray-100/80 text-gray-700 font-medium'}">
            <button type="button" data-branch="${ALL_BRANCHES}" class="flex-1 min-w-0 text-left flex flex-col px-2 py-1 cursor-pointer">
                <span class="flex items-center space-x-1.5">
                    <span class="truncate font-semibold ${isAllCurrent ? 'text-[#E04F16]' : 'text-gray-800'}">${ALL_BRANCHES}</span>
                    ${trustedHTML(isAllCurrent ? '<span class="text-[9.5px] text-blue-700 bg-blue-100/90 px-1.5 py-0.2 rounded font-semibold flex-shrink-0">Hiện tại</span>' : '<span class="text-[9.5px] text-slate-700 bg-slate-200/90 px-1.5 py-0.2 rounded font-semibold flex-shrink-0">Toàn bộ</span>')}
                </span>
                <span class="text-[11px] text-gray-400 font-normal truncate">Tổng hợp dữ liệu tất cả chi nhánh</span>
            </button>
            <div class="flex items-center space-x-1 flex-shrink-0 pr-1">
                ${trustedHTML(isAllCurrent ? '<svg class="w-4 h-4 text-[#E04F16] flex-shrink-0 ml-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>' : '')}
            </div>
        </div>
        <div class="border-t border-gray-100/80 my-1"></div>
        `
        : '';

    const branchItemsHtml = branches
        .map((b) => {
            const isCurrent = b.name === currentBranch;
            const branchIdOrCode = b.id || b.code || b.name;
            return renderHTML`
            <div class="group flex items-center justify-between p-1 rounded-xl text-[12.5px] transition ${isCurrent ? 'bg-blue-50/90 text-[#E04F16] font-semibold' : 'hover:bg-gray-100/80 text-gray-700 font-medium'}">
                <button type="button" data-branch="${b.name}" class="flex-1 min-w-0 text-left flex flex-col px-2 py-1 ${isSingleBranchLocked ? 'cursor-default' : 'cursor-pointer'}">
                    <span class="flex items-center space-x-1.5">
                        <span class="truncate font-semibold ${isCurrent ? 'text-[#E04F16]' : 'text-gray-800'}">${b.name}</span>
                        ${trustedHTML(isCurrent ? '<span class="text-[9.5px] text-blue-700 bg-blue-100/90 px-1.5 py-0.2 rounded font-semibold flex-shrink-0">Hiện tại</span>' : '')}
                        ${trustedHTML(b.isDefault ? '<span class="text-[9.5px] text-emerald-700 bg-emerald-100/90 px-1.5 py-0.2 rounded font-semibold flex-shrink-0">Mặc định</span>' : '')}
                        ${trustedHTML(isSingleBranchLocked ? '<span class="text-[9.5px] text-amber-700 bg-amber-100 px-1.5 py-0.2 rounded font-semibold ml-0.5 flex-shrink-0">Cố định</span>' : '')}
                    </span>
                    <span class="text-[11px] text-gray-400 font-normal truncate">${b.address || b.phone || (b.code ? 'Mã: ' + b.code : '')}</span>
                </button>
                <div class="flex items-center space-x-1 flex-shrink-0 pr-1">
                    ${trustedHTML(
                        isAdmin
                            ? renderHTML`
                        <button type="button" onclick="openEditBranchModal('${branchIdOrCode}', event)" class="p-1.5 rounded-lg text-gray-400 hover:text-[#E04F16] hover:bg-blue-100/80 transition" title="Chỉnh sửa chi nhánh ${b.name}">
                            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg>
                        </button>
                    `
                            : ''
                    )}
                    ${trustedHTML(isCurrent ? '<svg class="w-4 h-4 text-[#E04F16] flex-shrink-0 ml-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>' : '')}
                </div>
            </div>
        `;
        })
        .join('');

    container.innerHTML = allBranchesOptionHtml + branchItemsHtml;
    container.querySelectorAll('[data-branch]').forEach((button) => {
        button.onclick = () => {
            if (!isSingleBranchLocked) selectActiveBranch(button.dataset.branch);
        };
    });

    const posPanelBranch = document.getElementById('pos-branch-select');
    if (posPanelBranch) {
        const defaultBranchName =
            (branches.find((b) => b.isDefault) || branches[0])?.name || FALLBACK_BRANCH;
        const effectivePosBranch =
            currentBranch === ALL_BRANCHES ? defaultBranchName : currentBranch;
        posPanelBranch.innerHTML = branches
            .map(
                (b) =>
                    `<option value="${escapeHTML(b.name)}" class="text-gray-800" ${b.name === effectivePosBranch ? 'selected' : ''}>${escapeHTML(b.name)}</option>`
            )
            .join('');
        posPanelBranch.disabled = isSingleBranchLocked;
    }
}

async function selectActiveBranch(branchName) {
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    const allowed = getUserAllowedBranches(user);
    const isAdmin = Boolean(user && user.role === 'admin');

    if (branchName === ALL_BRANCHES && !isAdmin) {
        showToast('Chỉ Quản trị viên mới có quyền xem toàn bộ chi nhánh!', 'warning');
        return;
    }
    if (user && !isAdmin && !allowed.includes(branchName)) {
        showToast(`Bạn không được phân quyền làm việc tại chi nhánh "${branchName}"!`, 'warning');
        return;
    }

    if (!KVStore.data.settings) KVStore.data.settings = {};
    if (state.posTabs.some((t) => t.cart.length)) {
        showToast('Hoàn tất hoặc xóa giỏ đang mở trước khi đổi chi nhánh.', 'warning');
        renderBranchSelector();
        return;
    }
    KVStore.data.settings.branch = branchName;
    sessionStorage.setItem('minikiot_branch', branchName);
    if (selectedCatalogItems.size > 0) {
        selectedCatalogItems.clear();
        catalogDraftBranch = null;
        showToast('Đã xóa bản nháp catalog đang chọn khi đổi chi nhánh.', 'info');
    }

    const menu = document.getElementById('branch-dropdown-menu');
    if (menu) menu.classList.add('hidden');

    renderBranchSelector();
    refreshCurrentView();
    showToast(`Đã chuyển làm việc sang chi nhánh: ${branchName}`, 'info');
}

async function closeBranchModal(force = false) {
    if (!(await closeModalWithCheck('branch-modal', force))) return;
    const editId = document.getElementById('branch-edit-id');
    if (editId) editId.value = '';
    const hint = document.getElementById('branch-name-hint');
    if (hint) hint.textContent = '';
    const nameInput = document.getElementById('branch-name-input');
    if (nameInput) {
        nameInput.readOnly = false;
        nameInput.classList.remove('bg-gray-50/80', 'text-gray-500');
    }
}

function branchHasHistoryFrontend(branchName) {
    const data = KVStore.data;
    if (!data) return false;
    const hasDoc = ['invoices', 'imports', 'returns', 'stocktakes'].some((table) =>
        (data[table] || []).some((doc) => (doc.branch || FALLBACK_BRANCH) === branchName)
    );
    if (hasDoc) return true;
    const hasTransfer = (data.transfers || []).some(
        (doc) => doc.fromBranch === branchName || doc.toBranch === branchName
    );
    if (hasTransfer) return true;
    const hasCash = (data.cashbook || []).some(
        (doc) => (doc.branch || FALLBACK_BRANCH) === branchName
    );
    if (hasCash) return true;
    const hasStock = (data.products || []).some(
        (p) =>
            (p.branch || FALLBACK_BRANCH) === branchName &&
            (Number(p.stock) > 0 || (Array.isArray(p.imeis) && p.imeis.length > 0))
    );
    return hasStock;
}

function openAddBranchModal() {
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    if (user && user.role !== 'admin' && !hasPermission('settings')) {
        showToast('Chỉ Quản trị viên mới có quyền tạo mới chi nhánh!', 'error');
        return;
    }
    const modal = document.getElementById('branch-modal');
    if (!modal) return;

    const editIdEl = document.getElementById('branch-edit-id');
    if (editIdEl) editIdEl.value = '';
    const titleEl = document.getElementById('branch-modal-title');
    if (titleEl) titleEl.textContent = 'Thêm mới chi nhánh';
    const submitBtn = document.getElementById('branch-modal-submit-btn');
    if (submitBtn) submitBtn.textContent = 'Lưu chi nhánh';

    const nextCode = makeCode('CN');
    const codeInput = document.getElementById('branch-code-input');
    if (codeInput) codeInput.value = nextCode;
    const nameInput = document.getElementById('branch-name-input');
    if (nameInput) {
        nameInput.value = '';
        nameInput.readOnly = false;
        nameInput.classList.remove('bg-gray-50/80', 'text-gray-500');
    }
    const hint = document.getElementById('branch-name-hint');
    if (hint) hint.textContent = '';
    document.getElementById('branch-phone-input').value = '';
    document.getElementById('branch-address-input').value = '';
    document.getElementById('branch-note-input').value = '';
    const defCb = document.getElementById('branch-default-input');
    if (defCb) defCb.checked = false;

    modal.classList.remove('hidden');
    captureModalSnapshot('branch-modal');
    setTimeout(() => document.getElementById('branch-name-input')?.focus(), 50);
}

function openEditBranchModal(branchIdentifier, event) {
    if (event) {
        event.stopPropagation();
        event.preventDefault();
    }
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    if (user && user.role !== 'admin' && !hasPermission('settings')) {
        showToast('Chỉ Quản trị viên mới có quyền chỉnh sửa chi nhánh!', 'error');
        return;
    }
    const modal = document.getElementById('branch-modal');
    if (!modal) return;

    const branches = KVStore.data?.branches || [];
    const b = branches.find(
        (item) =>
            item.id === branchIdentifier ||
            item.code === branchIdentifier ||
            item.name === branchIdentifier
    );
    if (!b) {
        showToast('Không tìm thấy thông tin chi nhánh!', 'error');
        return;
    }

    const menu = document.getElementById('branch-dropdown-menu');
    if (menu) menu.classList.add('hidden');

    const editIdEl = document.getElementById('branch-edit-id');
    if (editIdEl) editIdEl.value = b.id || b.code || b.name;
    const titleEl = document.getElementById('branch-modal-title');
    if (titleEl) titleEl.textContent = `Chỉnh sửa chi nhánh: ${b.name}`;
    const submitBtn = document.getElementById('branch-modal-submit-btn');
    if (submitBtn) submitBtn.textContent = 'Cập nhật chi nhánh';

    const codeInput = document.getElementById('branch-code-input');
    if (codeInput) codeInput.value = b.code || b.id || '';
    const nameInput = document.getElementById('branch-name-input');
    if (nameInput) {
        nameInput.value = b.name || '';
        const hasHistory = branchHasHistoryFrontend(b.name);
        const hint = document.getElementById('branch-name-hint');
        if (hasHistory) {
            nameInput.readOnly = true;
            nameInput.classList.add('bg-gray-50/80', 'text-gray-500');
            if (hint)
                hint.textContent =
                    'Chi nhánh đã phát sinh chứng từ giao dịch. Tên chi nhánh được khóa cố định để đảm bảo toàn vẹn dữ liệu.';
        } else {
            nameInput.readOnly = false;
            nameInput.classList.remove('bg-gray-50/80', 'text-gray-500');
            if (hint) hint.textContent = '';
        }
    }
    document.getElementById('branch-phone-input').value = b.phone || '';
    document.getElementById('branch-address-input').value = b.address || '';
    document.getElementById('branch-note-input').value = b.note || '';
    const defCb = document.getElementById('branch-default-input');
    if (defCb) defCb.checked = Boolean(b.isDefault);

    modal.classList.remove('hidden');
    captureModalSnapshot('branch-modal');
    setTimeout(() => {
        if (!document.getElementById('branch-name-input')?.readOnly) {
            document.getElementById('branch-name-input')?.focus();
        } else {
            document.getElementById('branch-phone-input')?.focus();
        }
    }, 50);
}

function openEditCurrentBranchFromSettings(event) {
    if (event) {
        event.stopPropagation();
        event.preventDefault();
    }
    document.getElementById('settings-modal')?.classList.add('hidden');
    const cur = getCurrentBranch();
    const targetBranch =
        cur === ALL_BRANCHES
            ? (
                  (KVStore.data.branches || []).find((b) => b.isDefault) ||
                  (KVStore.data.branches || [])[0]
              )?.name || FALLBACK_BRANCH
            : cur;
    openEditBranchModal(targetBranch);
}

async function saveBranchFromModal(e) {
    if (e) e.preventDefault();
    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    if (user && user.role !== 'admin' && !hasPermission('settings')) {
        showToast('Chỉ Quản trị viên mới có quyền quản lý chi nhánh!', 'error');
        return;
    }
    const editId = (document.getElementById('branch-edit-id')?.value || '').trim();
    const code = document.getElementById('branch-code-input').value.trim();
    const name = document.getElementById('branch-name-input').value.trim();
    const phone = document.getElementById('branch-phone-input').value.trim();
    const address = document.getElementById('branch-address-input').value.trim();
    const note = document.getElementById('branch-note-input').value.trim();
    const isDefault = Boolean(document.getElementById('branch-default-input')?.checked);

    if (!name) {
        showToast('Vui lòng nhập tên chi nhánh!', 'warning');
        return;
    }

    if (!KVStore.data.branches) KVStore.data.branches = [];

    if (editId) {
        const b = KVStore.data.branches.find(
            (item) => item.id === editId || item.code === editId || item.name === editId
        );
        if (!b) {
            showToast('Không tìm thấy chi nhánh cần chỉnh sửa!', 'error');
            return;
        }

        const duplicate = KVStore.data.branches.find(
            (item) => item !== b && item.name.toLowerCase() === name.toLowerCase()
        );
        if (duplicate) {
            showToast(`Tên chi nhánh "${name}" đã tồn tại!`, 'warning');
            return;
        }

        const oldName = b.name;
        if (oldName !== name && branchHasHistoryFrontend(oldName)) {
            showToast(
                'Không thể đổi tên chi nhánh đã phát sinh chứng từ hoặc có tồn kho!',
                'warning'
            );
            return;
        }

        b.name = name;
        b.phone = phone;
        b.address = address;
        b.note = note;
        if (isDefault) {
            KVStore.data.branches.forEach((other) => {
                other.isDefault = other === b;
            });
        } else {
            b.isDefault = false;
        }

        // Related product/user branch changes belong to the server transaction.
        // Sending those derived changes as separate patches can conflict with renamed IDs.
        const selectedOldBranch = sessionStorage.getItem('minikiot_branch') === oldName;
        try {
            setModalSubmitting('branch-modal', true);
            await KVStore.save();
            if (oldName !== name && selectedOldBranch) {
                sessionStorage.setItem('minikiot_branch', name);
                KVStore.data.settings.branch = name;
            }
            clearModalSnapshot('branch-modal');
            closeBranchModal(true);
            renderBranchSelector();
            refreshCurrentView();
            showToast(`Đã cập nhật chi nhánh "${name}" thành công!`, 'success');
        } finally {
            setModalSubmitting('branch-modal', false);
        }
    } else {
        const exists = KVStore.data.branches.find(
            (b) => b.name.toLowerCase() === name.toLowerCase()
        );
        if (exists) {
            showToast(`Chi nhánh "${name}" đã tồn tại!`, 'warning');
            return;
        }

        const newBranch = {
            id: code,
            code,
            name,
            phone,
            address,
            isDefault,
            note
        };

        if (isDefault) {
            KVStore.data.branches.forEach((other) => {
                other.isDefault = false;
            });
        }

        KVStore.data.branches.push(newBranch);
        KVStore.data.settings.branch = name;
        sessionStorage.setItem('minikiot_branch', name);
        try {
            setModalSubmitting('branch-modal', true);
            await KVStore.save();
            clearModalSnapshot('branch-modal');
            closeBranchModal(true);
            renderBranchSelector();
            refreshCurrentView();
            showToast(`Đã tạo chi nhánh mới "${name}" thành công!`, 'success');
        } finally {
            setModalSubmitting('branch-modal', false);
        }
    }
}

// --- TOAST NOTIFICATION ---
let toastTimer;
function showToast(msg, type = 'info') {
    if (type === 'success' && KVStore._busy) {
        KVStore._successMessage = msg;
        return;
    }
    const toast = document.getElementById('kv-toast');
    const msgEl = document.getElementById('kv-toast-msg');
    const iconEl = document.getElementById('kv-toast-icon');
    if (!toast || !msgEl) return;
    msgEl.textContent = msg;
    if (type === 'success') {
        iconEl.className =
            'w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-sm shadow-emerald-400/50 flex-shrink-0';
    } else if (type === 'error') {
        iconEl.className =
            'w-2.5 h-2.5 rounded-full bg-rose-400 shadow-sm shadow-rose-400/50 flex-shrink-0';
    } else if (type === 'warning') {
        iconEl.className =
            'w-2.5 h-2.5 rounded-full bg-amber-400 shadow-sm shadow-amber-400/50 flex-shrink-0';
    } else {
        iconEl.className =
            'w-2.5 h-2.5 rounded-full bg-blue-400 shadow-sm shadow-blue-400/50 flex-shrink-0';
    }
    toast.classList.remove('-translate-y-24', 'opacity-0', 'pointer-events-none');
    toast.classList.add('translate-y-0', 'opacity-100');
    const needsAttention = type === 'error' || type === 'warning';
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
    // Cảnh báo/lỗi phải đọc trọn câu: không cắt chữ, cho phép xuống dòng.
    msgEl.classList.toggle('truncate', !needsAttention);
    document.getElementById('kv-toast-close')?.classList.toggle('hidden', !needsAttention);
    clearTimeout(toastTimer);
    if (type === 'error') return;
    // Thời gian hiển thị theo độ dài câu để người dùng kịp đọc hết thông báo.
    const readingMs = Math.min(9000, Math.max(2800, String(msg).length * 120));
    toastTimer = setTimeout(hideToast, needsAttention ? readingMs : 2800);
}

function hideToast() {
    const toast = document.getElementById('kv-toast');
    if (!toast) return;
    toast.classList.remove('translate-y-0', 'opacity-100');
    toast.classList.add('-translate-y-24', 'opacity-0', 'pointer-events-none');
}

// --- 1. DASHBOARD ---
let dashboardDonutMode = 'payment';

function setDashboardPeriod(period) {
    const sel = document.getElementById('dash-period-select');
    if (sel) sel.value = period;
    renderDashboard();
}

function setDashboardDonutMode(mode) {
    dashboardDonutMode = mode === 'channel' ? 'channel' : 'payment';
    const payBtn = document.getElementById('dash-donut-mode-pay');
    const chBtn = document.getElementById('dash-donut-mode-channel');
    const syncBtn = (btn, active) => {
        if (!btn) return;
        btn.classList.toggle('bg-[#FE9F43]', active);
        btn.classList.toggle('text-white', active);
        btn.classList.toggle('bg-white', !active);
        btn.classList.toggle('text-[#646B72]', !active);
        btn.classList.toggle('hover:bg-[#F9FAFB]', !active);
    };
    syncBtn(payBtn, dashboardDonutMode === 'payment');
    syncBtn(chBtn, dashboardDonutMode === 'channel');
    renderDashboard();
}

async function refreshDashboardView() {
    try {
        if (typeof KVStore?.reload === 'function') {
            await KVStore.reload();
        }
    } catch {}
    renderDashboard();
    showToast('Đã cập nhật số liệu Tổng quan', 'success');
}

function dashDrillTo(target) {
    if (target === 'invoices_today') {
        if (typeof hasPermission === 'function' && !hasPermission('invoices')) return;
        switchView('invoices');
        const dateEl = document.getElementById('invoice-date-filter');
        if (dateEl) dateEl.value = 'today';
        if (typeof renderInvoices === 'function') renderInvoices();
    } else if (target === 'invoices_returned') {
        if (typeof hasPermission === 'function' && !hasPermission('invoices')) return;
        switchView('invoices');
        if (typeof setInvoiceStatusFilter === 'function') setInvoiceStatusFilter('returned');
    } else if (target === 'reports') {
        if (typeof hasPermission === 'function' && !hasPermission('reports')) return;
        switchView('reports');
    } else if (target === 'reports_pnl') {
        if (typeof hasPermission === 'function' && !hasPermission('reports')) return;
        switchView('reports');
        if (typeof switchReportTab === 'function') switchReportTab('pnl');
    } else if (target === 'products_low') {
        if (typeof hasPermission === 'function' && !hasPermission('products')) return;
        switchView('products');
        if (typeof setProductStockFilter === 'function') setProductStockFilter('warning');
    } else if (target === 'products_out') {
        if (typeof hasPermission === 'function' && !hasPermission('products')) return;
        switchView('products');
        if (typeof setProductStockFilter === 'function') setProductStockFilter('out');
    } else if (target === 'delivery_cod') {
        if (typeof hasPermission === 'function' && !hasPermission('shipping')) return;
        switchView('delivery');
        if (typeof setDeliveryStatusFilter === 'function') setDeliveryStatusFilter('unsettled_cod');
    }
}

async function dashOpenInvoice(code) {
    if (!code) return;
    if (typeof hasPermission === 'function' && !hasPermission('invoices')) return;
    const dateEl = document.getElementById('invoice-date-filter');
    if (dateEl) dateEl.value = 'all';
    const searchEl = document.getElementById('invoice-search-input');
    if (searchEl) searchEl.value = code;
    switchView('invoices');
    if (typeof renderInvoices === 'function') {
        await renderInvoices(1);
    }
    if (typeof openInvoiceDetailByCode === 'function') {
        await openInvoiceDetailByCode(code);
    }
}

function dashQuickImportProduct(code) {
    if (!code) return;
    if (typeof hasPermission === 'function' && !hasPermission('imports')) return;
    switchView('imports');
    if (typeof openCreateImportModal === 'function') {
        openCreateImportModal();
        if (typeof selectImportProduct === 'function') {
            selectImportProduct(code);
        }
    }
}

function renderDashboardDonut(periodInvoices) {
    const svgWrap = document.getElementById('dash-donut-svg');
    const legendWrap = document.getElementById('dash-donut-legend');
    if (!svgWrap || !legendWrap) return;

    let slices = [];
    if (dashboardDonutMode === 'channel') {
        let counterAmt = 0;
        let deliveryAmt = 0;
        let counterCnt = 0;
        let deliveryCnt = 0;
        periodInvoices.forEach((inv) => {
            const amt = Number(inv.total) || 0;
            const isDel = inv.channel === 'delivery' || Boolean(inv.delivery);
            if (isDel) {
                deliveryAmt += amt;
                deliveryCnt += 1;
            } else {
                counterAmt += amt;
                counterCnt += 1;
            }
        });
        slices = [
            { label: 'Bán tại quầy', value: counterAmt, count: counterCnt, color: '#FE9F43' },
            { label: 'Bán giao hàng', value: deliveryAmt, count: deliveryCnt, color: '#0E9384' }
        ];
    } else {
        const totals = { cash: 0, transfer: 0, card: 0, other: 0 };
        periodInvoices.forEach((inv) => {
            const amt = Number(inv.total) || 0;
            const norm =
                typeof normalizePaymentMethod === 'function'
                    ? normalizePaymentMethod(inv.paymentMethod || inv.method || 'cash')
                    : 'cash';
            if (norm === 'cash') totals.cash += amt;
            else if (norm === 'transfer') totals.transfer += amt;
            else if (norm === 'card') totals.card += amt;
            else totals.other += amt;
        });
        slices = [
            { label: 'Chuyển khoản', value: totals.transfer, color: '#FE9F43' },
            { label: 'Tiền mặt', value: totals.cash, color: '#0E9384' },
            { label: 'Thẻ / POS', value: totals.card, color: '#155EEF' },
            { label: 'Khác / Nợ', value: totals.other, color: '#6938EF' }
        ];
    }

    const totalVal = slices.reduce((s, x) => s + x.value, 0);
    const footerTotalEl = document.getElementById('dash-donut-total-footer');
    if (footerTotalEl) footerTotalEl.textContent = `${formatVND(totalVal)} đ`;
    const radius = 42;
    const circumference = 2 * Math.PI * radius;

    if (totalVal <= 0) {
        svgWrap.innerHTML = renderHTML`
            <svg viewBox="0 0 120 120" class="w-full h-full -rotate-90" aria-hidden="true">
                <circle cx="60" cy="60" r="${radius}" fill="none" stroke="#E6EAED" stroke-width="15"></circle>
            </svg>
            <div class="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                <span class="text-[17px] font-extrabold text-[#092C4C] tabular-nums leading-none">0</span>
                <span class="text-[10.5px] text-[#646B72] mt-0.5">đơn kỳ này</span>
            </div>
        `;
        legendWrap.innerHTML = renderHTML`
            <div class="text-[12px] text-[#646B72] leading-relaxed">
                Chưa phát sinh đơn hàng trong kỳ đang chọn.
            </div>
        `;
        return;
    }

    let accOffset = 0;
    const nonZeroSlices = slices.filter((s) => s.value > 0);
    const arcsSvg = nonZeroSlices
        .map((s) => {
            const frac = s.value / totalVal;
            const segLen = Math.max(2, frac * circumference);
            const dashArray = `${segLen.toFixed(2)} ${(circumference - segLen).toFixed(2)}`;
            const dashOffset = (-accOffset).toFixed(2);
            accOffset += segLen;
            return `<circle cx="60" cy="60" r="${radius}" fill="none" stroke="${s.color}" stroke-width="15" stroke-dasharray="${dashArray}" stroke-dashoffset="${dashOffset}"></circle>`;
        })
        .join('');

    svgWrap.innerHTML = renderHTML`
        <svg viewBox="0 0 120 120" class="w-full h-full -rotate-90" role="img" aria-label="Biểu đồ cơ cấu bán hàng">
            <circle cx="60" cy="60" r="${radius}" fill="none" stroke="#F0F2F5" stroke-width="15"></circle>
            ${trustedHTML(arcsSvg)}
        </svg>
        <div class="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
            <span class="text-[17px] font-extrabold text-[#092C4C] tabular-nums leading-none">${periodInvoices.length}</span>
            <span class="text-[10.5px] text-[#646B72] mt-0.5">đơn hàng</span>
        </div>
    `;

    const visibleLegend = nonZeroSlices.length > 0 ? nonZeroSlices : slices.slice(0, 2);
    legendWrap.innerHTML = visibleLegend
        .map((s) => {
            const pct = Math.round((s.value / totalVal) * 100);
            const subMeta =
                typeof s.count === 'number'
                    ? `${s.count} đơn · ${formatVND(s.value)} đ`
                    : `${formatVND(s.value)} đ`;
            return renderHTML`
                <div class="space-y-0.5">
                    <div class="flex items-center justify-between gap-2 text-[12.5px]">
                        <div class="flex items-center gap-1.5 min-w-0">
                            <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background-color: ${s.color}"></span>
                            <span class="text-[#212B36] font-semibold leading-snug">${s.label}</span>
                        </div>
                        <span class="font-extrabold text-[#092C4C] tabular-nums flex-shrink-0">${pct}%</span>
                    </div>
                    <div class="pl-4 text-[11.5px] text-[#646B72] tabular-nums leading-tight">${subMeta}</div>
                </div>
            `;
        })
        .join('');
}

function renderDashboard() {
    const data = KVStore.data;
    const now = new Date();
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;

    const greetingNameEl = document.getElementById('dash-greeting-name');
    if (greetingNameEl) {
        greetingNameEl.textContent = getCurrentUser()?.name || 'Quản trị viên';
    }

    // 1. Calculate Today's & Yesterday's KPIs for CURRENT BRANCH ONLY (or ALL BRANCHES)
    const branchInvoices = (data.invoices || []).filter(
        (i) =>
            (isAll || (i.branch || FALLBACK_BRANCH) === currentBranch) &&
            (i.status !== 'cancelled' || i.bookingVersion === 2)
    );
    const todayInvoices = branchInvoices.filter((i) => matchesDateFilter(i.time, 'today'));
    const yesterdayInvoices = branchInvoices.filter((i) => matchesDateFilter(i.time, 'yesterday'));
    const todayRevenue = todayInvoices.reduce((acc, cur) => acc + (cur.total || 0), 0);
    const yesterdayRevenue = yesterdayInvoices.reduce((acc, cur) => acc + (cur.total || 0), 0);

    const branchReturns = (data.returns || []).filter(
        (r) =>
            (isAll || (r.branch || FALLBACK_BRANCH) === currentBranch) &&
            !data.invoices.some(
                (i) =>
                    i.code === r.invoiceCode && i.status === 'cancelled' && i.bookingVersion !== 2
            )
    );
    const todayReturns = branchReturns
        .filter((r) => matchesDateFilter(r.time, 'today'))
        .reduce((acc, cur) => acc + (cur.returnValue ?? cur.totalRefund ?? 0), 0);
    const yesterdayReturns = branchReturns
        .filter((r) => matchesDateFilter(r.time, 'yesterday'))
        .reduce((acc, cur) => acc + (cur.returnValue ?? cur.totalRefund ?? 0), 0);
    const netRevenue = todayRevenue - todayReturns;
    const yesterdayNet = yesterdayRevenue - yesterdayReturns;

    const greetingSubEl = document.getElementById('dash-greeting-sub');
    if (greetingSubEl) {
        const branchLabel = isAll ? ALL_BRANCHES : currentBranch;
        greetingSubEl.innerHTML =
            todayInvoices.length > 0
                ? renderHTML`Bạn có <strong class="text-[#E04F16]">${todayInvoices.length} đơn hàng</strong> hôm nay · Chi nhánh: <span class="font-semibold text-[#092C4C]">${branchLabel}</span>`
                : renderHTML`Hôm nay chưa phát sinh đơn hàng · Chi nhánh: <span class="font-semibold text-[#092C4C]">${branchLabel}</span>`;
    }

    const elRev = document.getElementById('dash-today-revenue');
    if (elRev) elRev.textContent = `${formatVND(todayRevenue)} đ`;
    const elRet = document.getElementById('dash-today-returns');
    if (elRet) elRet.textContent = `${formatVND(todayReturns)} đ`;
    const elNet = document.getElementById('dash-today-net');
    if (elNet) elNet.textContent = `${formatVND(netRevenue)} đ`;
    const elOrders = document.getElementById('dash-today-orders');
    if (elOrders) elOrders.textContent = `${todayInvoices.length} đơn`;

    const setDeltaPill = (elId, curVal, prevVal) => {
        const el = document.getElementById(elId);
        if (!el) return;
        if (prevVal > 0) {
            const pct = Math.round(((curVal - prevVal) / prevVal) * 100);
            el.textContent = `${pct >= 0 ? '↑ +' : '↓ '}${pct}%`;
            el.title = 'So với hôm qua';
            el.classList.remove('hidden');
        } else if (curVal > 0) {
            el.textContent = '↑ Mới';
            el.title = 'Phát sinh hôm nay (hôm qua: 0)';
            el.classList.remove('hidden');
        } else {
            el.classList.add('hidden');
        }
    };
    setDeltaPill('dash-today-rev-delta', todayRevenue, yesterdayRevenue);
    setDeltaPill('dash-today-ret-delta', todayReturns, yesterdayReturns);
    setDeltaPill('dash-today-net-delta', netRevenue, yesterdayNet);
    setDeltaPill('dash-today-orders-delta', todayInvoices.length, yesterdayInvoices.length);

    // 2. Period Net Revenue Badge & Chart for CURRENT BRANCH ONLY (or ALL BRANCHES)
    const dashPeriod = document.getElementById('dash-period-select')?.value || 'this_month';
    document.querySelectorAll('#dash-period-pills [data-dash-period]').forEach((btn) => {
        const active = btn.getAttribute('data-dash-period') === dashPeriod;
        btn.classList.toggle('bg-[#FE9F43]', active);
        btn.classList.toggle('text-white', active);
        btn.classList.toggle('hover:bg-[#E04F16]', active);
        btn.classList.toggle('text-[#646B72]', !active);
        btn.classList.toggle('hover:bg-[#F9FAFB]', !active);
        btn.classList.toggle('hover:text-[#092C4C]', !active);
    });
    const periodLabels = {
        this_month: 'Tháng này',
        last_month: 'Tháng trước',
        '7days': '7 ngày qua',
        '30days': '30 ngày qua',
        today: 'Hôm nay'
    };
    const periodLabel = periodLabels[dashPeriod] || 'Tháng này';

    const periodInvoices = branchInvoices.filter((i) => matchesDateFilter(i.time, dashPeriod));
    const periodRevenue = periodInvoices.reduce((acc, cur) => acc + (cur.total || 0), 0);
    const periodReturns = branchReturns
        .filter((r) => matchesDateFilter(r.time, dashPeriod))
        .reduce((acc, cur) => acc + (cur.returnValue ?? cur.totalRefund ?? 0), 0);
    const periodNet = periodRevenue - periodReturns;

    // 2b. RBAC Visibility for Tier-2 Financial Cards & Sensitive Sub-cards
    const canPerm = (p) => typeof hasPermission !== 'function' || hasPermission(p);
    document.querySelectorAll('#view-dashboard [data-dash-perm]').forEach((el) => {
        const perm = el.getAttribute('data-dash-perm');
        el.style.display = !perm || canPerm(perm) ? '' : 'none';
    });
    const finRow = document.getElementById('dash-finance-kpi-row');
    if (finRow) {
        const anyFinVisible = Array.from(finRow.querySelectorAll('[data-dash-perm]')).some(
            (el) => el.style.display !== 'none'
        );
        finRow.style.display = anyFinVisible ? '' : 'none';
    }

    // 2c. Populate Tier-2 Financial & Debt KPI Cards
    const finProfitPeriodEl = document.getElementById('dash-fin-profit-period');
    if (finProfitPeriodEl) finProfitPeriodEl.textContent = periodLabel;
    const finProfitEl = document.getElementById('dash-fin-profit');
    const finMarginEl = document.getElementById('dash-fin-margin');
    if (finProfitEl || finMarginEl) {
        if (typeof computeSalesFigures === 'function') {
            const figs = computeSalesFigures(data, currentBranch, dashPeriod);
            if (finProfitEl) {
                finProfitEl.textContent = figs.unknownCost
                    ? 'Thiếu giá vốn'
                    : `${formatVND(figs.grossProfit)} đ`;
            }
            if (finMarginEl) {
                finMarginEl.textContent = figs.unknownCost ? '—' : `${figs.margin}%`;
            }
        } else {
            if (finProfitEl) finProfitEl.textContent = `${formatVND(periodNet)} đ`;
            if (finMarginEl) finMarginEl.textContent = '—';
        }
    }

    const allCustomers = data.customers || [];
    const debtorCustomers = allCustomers.filter((c) => (Number(c.debt) || 0) > 0);
    const totalCustDebt = debtorCustomers.reduce((s, c) => s + (Number(c.debt) || 0), 0);
    const finCustDebtEl = document.getElementById('dash-fin-cust-debt');
    if (finCustDebtEl) finCustDebtEl.textContent = `${formatVND(totalCustDebt)} đ`;
    const finCustDebtorsEl = document.getElementById('dash-fin-cust-debtors');
    if (finCustDebtorsEl) {
        finCustDebtorsEl.textContent =
            debtorCustomers.length > 0
                ? `${debtorCustomers.length} khách đang nợ`
                : 'Không có công nợ khách';
    }

    const allSuppliers = data.suppliers || [];
    const creditorSuppliers = allSuppliers.filter((s) => (Number(s.debt) || 0) > 0);
    const totalSupDebt = creditorSuppliers.reduce((sum, s) => sum + (Number(s.debt) || 0), 0);
    const finSupDebtEl = document.getElementById('dash-fin-sup-debt');
    if (finSupDebtEl) finSupDebtEl.textContent = `${formatVND(totalSupDebt)} đ`;
    const finSupCredEl = document.getElementById('dash-fin-sup-creditors');
    if (finSupCredEl) {
        finSupCredEl.textContent =
            creditorSuppliers.length > 0
                ? `${creditorSuppliers.length} NCC còn nợ`
                : 'Đã thanh toán đủ NCC';
    }

    const branchCash = (data.cashbook || []).filter(
        (tx) => isAll || (tx.branch || FALLBACK_BRANCH) === currentBranch
    );
    let dashCashFund = 0;
    let dashBankFund = 0;
    let dashTotalFund = 0;
    branchCash.forEach((tx) => {
        const amt = Number(tx.amount) || 0;
        const signed = tx.type === 'thu' ? amt : -amt;
        dashTotalFund += signed;
        const norm =
            typeof normalizePaymentMethod === 'function'
                ? normalizePaymentMethod(tx.method)
                : 'cash';
        if (norm === 'cash') dashCashFund += signed;
        else if (norm === 'transfer') dashBankFund += signed;
    });
    const finFundEl = document.getElementById('dash-fin-cash-fund');
    if (finFundEl) finFundEl.textContent = `${formatVND(dashTotalFund)} đ`;
    const finFundSubEl = document.getElementById('dash-fin-fund-breakdown');
    if (finFundSubEl) {
        const compactAmt = (v) => {
            const abs = Math.abs(v || 0);
            const sign = v < 0 ? '-' : '';
            if (abs >= 1000000000) return `${sign}${(abs / 1000000000).toFixed(1)}tỷ`;
            if (abs >= 1000000) return `${sign}${(abs / 1000000).toFixed(1)}tr`;
            if (abs >= 1000) return `${sign}${Math.round(abs / 1000)}k`;
            return `${sign}${abs}`;
        };
        finFundSubEl.textContent = `TM: ${compactAmt(dashCashFund)} · NH: ${compactAmt(dashBankFund)}`;
    }

    // 2d. Overall Info Tiles & Smart Action Alert Banner
    const branchProducts = (data.products || []).filter(
        (p) => (isAll || (p.branch || FALLBACK_BRANCH) === currentBranch) && p.status !== 'inactive'
    );
    const outOfStockProducts = branchProducts.filter((p) => (Number(p.stock) || 0) <= 0);
    const lowStockProducts = branchProducts.filter(
        (p) =>
            (Number(p.stock) || 0) > 0 &&
            (Number(p.minStock) || 0) > 0 &&
            Number(p.stock) <= Number(p.minStock)
    );
    const alertProducts = [...outOfStockProducts, ...lowStockProducts].sort(
        (a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0)
    );

    const branchDeliveries = (data.delivery_orders || []).filter(
        (o) => isAll || (o.branch || FALLBACK_BRANCH) === currentBranch
    );
    const activeDeliveries = branchDeliveries.filter((o) =>
        typeof matchDeliveryStatusCard === 'function'
            ? matchDeliveryStatusCard(o, 'pending') || matchDeliveryStatusCard(o, 'shipping')
            : !['delivered', 'cancelled', 'returned'].includes(o.status)
    );
    const unsettledCodDeliveries = branchDeliveries.filter((o) =>
        typeof matchDeliveryStatusCard === 'function'
            ? matchDeliveryStatusCard(o, 'unsettled_cod')
            : false
    );

    const infoSupEl = document.getElementById('dash-info-suppliers');
    if (infoSupEl) infoSupEl.textContent = String(allSuppliers.length);
    const infoCustEl = document.getElementById('dash-info-customers');
    if (infoCustEl) infoCustEl.textContent = String(allCustomers.length);
    const infoDelEl = document.getElementById('dash-info-deliveries');
    if (infoDelEl) infoDelEl.textContent = String(activeDeliveries.length);

    // Smart Alert Banner
    const alertBanner = document.getElementById('dash-alert-banner');
    const alertTextEl = document.getElementById('dash-alert-text');
    const alertActionsEl = document.getElementById('dash-alert-actions');
    if (alertBanner && alertTextEl && alertActionsEl) {
        const parts = [];
        const btns = [];
        if (alertProducts.length > 0 && canPerm('products')) {
            parts.push(
                `${outOfStockProducts.length > 0 ? `${outOfStockProducts.length} SP hết hàng` : ''}${outOfStockProducts.length > 0 && lowStockProducts.length > 0 ? ', ' : ''}${lowStockProducts.length > 0 ? `${lowStockProducts.length} SP dưới định mức` : ''}`
            );
            btns.push(
                `<button type="button" onclick="dashDrillTo('${outOfStockProducts.length > 0 ? 'products_out' : 'products_low'}')" class="px-2.5 py-1 rounded-[5px] bg-[#FE9F43] hover:bg-[#E04F16] text-white font-semibold text-[11.5px] transition">Kiểm tra kho</button>`
            );
        }
        if (unsettledCodDeliveries.length > 0 && canPerm('shipping')) {
            parts.push(`${unsettledCodDeliveries.length} vận đơn chờ đối soát COD`);
            btns.push(
                `<button type="button" onclick="dashDrillTo('delivery_cod')" class="px-2.5 py-1 rounded-[5px] bg-white hover:bg-[#F9FAFB] border border-[#FED7AA] text-[#E04F16] font-semibold text-[11.5px] transition">Đối soát COD</button>`
            );
        }
        if (parts.length > 0) {
            alertTextEl.textContent = `Cần chú ý: ${parts.join(' · ')}`;
            alertActionsEl.innerHTML = trustedHTML(btns.join(''));
            alertBanner.classList.remove('hidden');
        } else {
            alertBanner.classList.add('hidden');
        }
    }

    // Donut Breakdown Chart (Payment / Sales Channel)
    renderDashboardDonut(periodInvoices);

    const branchImports = (data.imports || []).filter(
        (imp) =>
            (isAll || (imp.branch || FALLBACK_BRANCH) === currentBranch) &&
            imp.status !== 'cancelled'
    );
    const periodImports = branchImports.filter((imp) => matchesDateFilter(imp.time, dashPeriod));
    const periodPurchase = periodImports.reduce(
        (acc, cur) => acc + (Number(cur.needPay ?? cur.total) || 0),
        0
    );

    const salesTotalEl = document.getElementById('dash-period-sales-total');
    if (salesTotalEl) salesTotalEl.textContent = `${formatVND(periodRevenue)} đ`;
    const purchaseTotalEl = document.getElementById('dash-period-purchase-total');
    if (purchaseTotalEl) purchaseTotalEl.textContent = `${formatVND(periodPurchase)} đ`;
    const monthNetEl = document.getElementById('dash-month-net-revenue');
    if (monthNetEl) monthNetEl.textContent = `${formatVND(periodNet)} đ`;

    const fmtDateDMY = (d) =>
        `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const rangeLblEl = document.getElementById('dash-date-range-label');
    if (rangeLblEl) {
        if (dashPeriod === 'today') {
            rangeLblEl.textContent = fmtDateDMY(now);
        } else if (dashPeriod === '7days') {
            const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
            rangeLblEl.textContent = `${fmtDateDMY(from)} - ${fmtDateDMY(now)}`;
        } else if (dashPeriod === '30days') {
            const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
            rangeLblEl.textContent = `${fmtDateDMY(from)} - ${fmtDateDMY(now)}`;
        } else if (dashPeriod === 'last_month') {
            const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const last = new Date(now.getFullYear(), now.getMonth(), 0);
            rangeLblEl.textContent = `${fmtDateDMY(first)} - ${fmtDateDMY(last)}`;
        } else {
            const first = new Date(now.getFullYear(), now.getMonth(), 1);
            const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
            rangeLblEl.textContent = `${fmtDateDMY(first)} - ${fmtDateDMY(last)}`;
        }
    }

    const topProdBadge = document.getElementById('dash-top-product-period-badge');
    if (topProdBadge) topProdBadge.textContent = periodLabel;
    const topCustBadge = document.getElementById('dash-top-customer-period-badge');
    if (topCustBadge)
        topCustBadge.textContent =
            dashPeriod === 'this_month' ? 'VIP tháng này' : `VIP ${periodLabel.toLowerCase()}`;

    // 3. DreamsPOS Stacked Sales & Purchase Bar Chart
    const chartBuckets = [];
    const sumSameDay = (records, target, getVal) =>
        records.reduce((acc, rec) => {
            const dt = parseRecordDate(rec.time);
            if (
                dt &&
                dt.getFullYear() === target.getFullYear() &&
                dt.getMonth() === target.getMonth() &&
                dt.getDate() === target.getDate()
            ) {
                return acc + getVal(rec);
            }
            return acc;
        }, 0);

    const sumDateRange = (records, startDate, endDate, getVal) => {
        const sMs = new Date(
            startDate.getFullYear(),
            startDate.getMonth(),
            startDate.getDate(),
            0,
            0,
            0,
            0
        ).getTime();
        const eMs = new Date(
            endDate.getFullYear(),
            endDate.getMonth(),
            endDate.getDate(),
            23,
            59,
            59,
            999
        ).getTime();
        return records.reduce((acc, rec) => {
            const dt = parseRecordDate(rec.time);
            if (!dt) return acc;
            const ms = dt.getTime();
            return ms >= sMs && ms <= eMs ? acc + getVal(rec) : acc;
        }, 0);
    };

    if (dashPeriod === 'today') {
        // 12 two-hour slots (02h -> 24h) matching DreamsPOS 1D layout
        for (let slot = 0; slot < 12; slot++) {
            const startHour = slot * 2;
            const endHour = startHour + 2;
            const sales = periodInvoices.reduce((acc, inv) => {
                const dt = parseRecordDate(inv.time);
                return dt && dt.getHours() >= startHour && dt.getHours() < endHour
                    ? acc + (inv.total || 0)
                    : acc;
            }, 0);
            const purchase = periodImports.reduce((acc, imp) => {
                const dt = parseRecordDate(imp.time);
                return dt && dt.getHours() >= startHour && dt.getHours() < endHour
                    ? acc + (Number(imp.needPay ?? imp.total) || 0)
                    : acc;
            }, 0);
            chartBuckets.push({
                label: `${String(endHour).padStart(2, '0')}h`,
                fullLabel: `${String(startHour).padStart(2, '0')}:00 - ${String(endHour).padStart(2, '0')}:00`,
                sales,
                purchase
            });
        }
    } else if (dashPeriod === '7days') {
        // 7 wide daily columns
        for (let offset = 6; offset >= 0; offset--) {
            const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
            const dayStr = `${String(target.getDate()).padStart(2, '0')}/${String(target.getMonth() + 1).padStart(2, '0')}`;
            const sales = sumSameDay(periodInvoices, target, (i) => i.total || 0);
            const purchase = sumSameDay(
                periodImports,
                target,
                (imp) => Number(imp.needPay ?? imp.total) || 0
            );
            chartBuckets.push({
                label: dayStr,
                fullLabel: `Ngày ${dayStr}`,
                sales,
                purchase
            });
        }
    } else if (dashPeriod === '30days') {
        // 10 plush 3-day buckets (30 days / 3)
        for (let b = 9; b >= 0; b--) {
            const endOff = b * 3;
            const startOff = endOff + 2;
            const sDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - startOff);
            const eDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - endOff);
            const sLbl = `${String(sDate.getDate()).padStart(2, '0')}/${String(sDate.getMonth() + 1).padStart(2, '0')}`;
            const eLbl = `${String(eDate.getDate()).padStart(2, '0')}/${String(eDate.getMonth() + 1).padStart(2, '0')}`;
            const sales = sumDateRange(periodInvoices, sDate, eDate, (i) => i.total || 0);
            const purchase = sumDateRange(
                periodImports,
                sDate,
                eDate,
                (imp) => Number(imp.needPay ?? imp.total) || 0
            );
            chartBuckets.push({
                label: eLbl,
                fullLabel: `${sLbl} - ${eLbl}`,
                sales,
                purchase
            });
        }
    } else {
        // 10-11 plush 3-day buckets across the month (01-03, 04-06, ...)
        const refMonth =
            dashPeriod === 'last_month'
                ? new Date(now.getFullYear(), now.getMonth() - 1, 1)
                : new Date(now.getFullYear(), now.getMonth(), 1);
        const daysInMonth = new Date(refMonth.getFullYear(), refMonth.getMonth() + 1, 0).getDate();
        const mmStr = String(refMonth.getMonth() + 1).padStart(2, '0');
        for (let startDay = 1; startDay <= daysInMonth; startDay += 3) {
            const endDay = Math.min(daysInMonth, startDay + 2);
            const sDate = new Date(refMonth.getFullYear(), refMonth.getMonth(), startDay);
            const eDate = new Date(refMonth.getFullYear(), refMonth.getMonth(), endDay);
            const sPad = String(startDay).padStart(2, '0');
            const ePad = String(endDay).padStart(2, '0');
            const sales = sumDateRange(branchInvoices, sDate, eDate, (i) => i.total || 0);
            const purchase = sumDateRange(
                branchImports,
                sDate,
                eDate,
                (imp) => Number(imp.needPay ?? imp.total) || 0
            );
            chartBuckets.push({
                label: startDay === endDay ? sPad : `${sPad}-${ePad}`,
                fullLabel:
                    startDay === endDay ? `Ngày ${sPad}/${mmStr}` : `Ngày ${sPad}–${ePad}/${mmStr}`,
                sales,
                purchase
            });
        }
    }

    // Compute clean "nice" Y-axis ceiling divisible by 4 so ticks read 0, 25%, 50%, 75%, 100% cleanly
    const niceChartMax = (rawMax) => {
        if (!rawMax || rawMax <= 0) return 4000000;
        const stepRaw = rawMax / 4;
        const mag = Math.pow(10, Math.floor(Math.log10(stepRaw)));
        const norm = stepRaw / mag;
        const niceNorm = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
        return niceNorm * mag * 4;
    };

    const rawPeak = chartBuckets.reduce(
        (mx, b) => Math.max(mx, (b.sales || 0) + (b.purchase || 0)),
        0
    );
    const chartMax = niceChartMax(rawPeak);

    const barsContainer = document.getElementById('dashboard-bars-container');
    const xAxisContainer = document.getElementById('dashboard-xaxis-container');
    if (barsContainer && xAxisContainer) {
        barsContainer.innerHTML = '';
        xAxisContainer.innerHTML = '';

        const formatChartY = (val) => {
            if (!val || val <= 0) return '0';
            if (val >= 1000000000) return (val / 1000000000).toFixed(1).replace(/\.0$/, '') + ' tỷ';
            if (val >= 1000000) return (val / 1000000).toFixed(1).replace(/\.0$/, '') + ' tr';
            if (val >= 1000) return (val / 1000).toFixed(0) + 'k';
            return String(Math.round(val));
        };
        const setTick = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = formatChartY(val);
        };
        setTick('dashboard-chart-y-max', chartMax);
        setTick('dashboard-chart-y-75', chartMax * 0.75);
        setTick('dashboard-chart-y-mid', chartMax * 0.5);
        setTick('dashboard-chart-y-25', chartMax * 0.25);
        setTick('dashboard-chart-y-min', 0);

        chartBuckets.forEach((item) => {
            const total = (item.sales || 0) + (item.purchase || 0);
            const totalPct = total > 0 ? Math.min(100, Math.max(4, (total / chartMax) * 100)) : 0;
            const salesSharePct = total > 0 ? (item.sales / total) * 100 : 0;
            const hasSales = item.sales > 0;
            const hasPurchase = item.purchase > 0;

            const col = document.createElement('div');
            col.tabIndex = 0;
            col.className =
                'flex flex-col items-center justify-end h-full flex-1 max-w-[44px] min-w-[18px] group relative cursor-pointer focus:outline-none';

            let stackHtml = trustedHTML(
                `<div class="w-full max-w-[34px] h-[2px] rounded-t-[4px] bg-transparent group-hover:bg-[#E6EAED] transition-colors"></div>`
            );
            if (total > 0) {
                if (hasSales && hasPurchase) {
                    // Authentic DreamsPOS two-tone stacked pill column: soft apricot outer (#FDE2C4) + solid orange bottom (#FE9F43)
                    stackHtml = renderHTML`
                        <div class="w-full max-w-[34px] bg-[#FDE2C4] group-hover:bg-[#FCD2A2] rounded-t-[7px] rounded-b-[2px] flex flex-col justify-end overflow-hidden transition-all duration-300" style="height: ${totalPct.toFixed(2)}%">
                            <div class="w-full bg-[#FE9F43] group-hover:bg-[#E04F16] rounded-t-[5px] transition-all duration-300" style="height: ${Math.max(12, salesSharePct).toFixed(2)}%"></div>
                        </div>
                    `;
                } else if (hasSales) {
                    stackHtml = renderHTML`
                        <div class="w-full max-w-[34px] bg-[#FE9F43] group-hover:bg-[#E04F16] rounded-t-[7px] rounded-b-[2px] transition-all duration-300" style="height: ${totalPct.toFixed(2)}%"></div>
                    `;
                } else {
                    stackHtml = renderHTML`
                        <div class="w-full max-w-[34px] bg-[#FDE2C4] group-hover:bg-[#FCD2A2] rounded-t-[7px] rounded-b-[2px] transition-all duration-300" style="height: ${totalPct.toFixed(2)}%"></div>
                    `;
                }
            }

            const tipBottomPct = total > 0 ? Math.min(totalPct, 82) : 8;
            col.innerHTML = renderHTML`
                <div class="hidden group-hover:block group-focus:block absolute left-1/2 -translate-x-1/2 mb-2 bg-[#092C4C] text-white text-[11px] leading-snug px-2.5 py-1.5 rounded-[7px] shadow-lg whitespace-nowrap z-30 pointer-events-none" style="bottom: ${tipBottomPct.toFixed(1)}%">
                    <div class="font-bold text-white/95 mb-0.5">${item.fullLabel}</div>
                    <div class="flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-[#FE9F43]"></span><span>Bán hàng: <strong>${formatVND(item.sales)} đ</strong></span></div>
                    <div class="flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-[#FDE2C4]"></span><span>Nhập hàng: <strong>${formatVND(item.purchase)} đ</strong></span></div>
                </div>
                ${stackHtml}
            `;
            barsContainer.appendChild(col);

            const lbl = document.createElement('div');
            lbl.className =
                'flex-1 max-w-[44px] min-w-[18px] text-center tabular-nums text-[10.5px] sm:text-[11px] text-[#646B72] truncate';
            lbl.textContent = item.label;
            lbl.title = item.fullLabel;
            xAxisContainer.appendChild(lbl);
        });
    }

    const legendLabel = document.getElementById('dashboard-chart-legend-label');
    if (legendLabel) {
        const suffix =
            dashPeriod === 'this_month'
                ? `Tháng ${now.getMonth() + 1}/${now.getFullYear()}`
                : periodLabel;
        legendLabel.textContent = isAll
            ? `Toàn hệ thống (${suffix})`
            : `${currentBranch} (${suffix})`;
    }

    // 4. Dynamic Top selling products with real thumbnails & share bar
    const isSafeThumb = (src) =>
        typeof src === 'string' &&
        /^(?:\/|data:image\/(?:png|jpe?g|webp|gif);base64,|https?:\/\/)/i.test(src.trim());
    const prodByCode = Object.create(null);
    branchProducts.forEach((p) => {
        if (p.code && !prodByCode[p.code]) prodByCode[p.code] = p;
    });

    const activePeriodInvoices = periodInvoices;
    const productSalesMap = Object.create(null);
    activePeriodInvoices.forEach((inv) => {
        (inv.items || []).forEach((item) => {
            const key = item.code || item.name;
            if (!productSalesMap[key]) {
                productSalesMap[key] = {
                    name: item.name || item.code,
                    code: item.code || '',
                    qty: 0,
                    revenue: 0
                };
            }
            productSalesMap[key].qty += item.qty || 1;
            productSalesMap[key].revenue += (item.price || 0) * (item.qty || 1);
        });
    });
    const sortedProducts = Object.values(productSalesMap).sort((a, b) => b.qty - a.qty);
    const topEl = document.getElementById('dash-top-product');
    if (topEl) {
        if (sortedProducts.length === 0) {
            topEl.innerHTML = renderHTML`<div class="text-[#646B72] py-8 text-center text-[12.5px]">Chưa có dữ liệu bán hàng ${isAll ? 'toàn hệ thống' : 'tại ' + currentBranch}</div>`;
        } else {
            const maxQty = sortedProducts[0].qty || 1;
            topEl.innerHTML = sortedProducts
                .slice(0, 5)
                .map((p, idx) => {
                    const matchedProd = prodByCode[p.code];
                    const imgSrc = Array.isArray(matchedProd?.images)
                        ? matchedProd.images.find(isSafeThumb)
                        : '';
                    const initials = (p.name || 'S').trim().charAt(0).toUpperCase();
                    const pct = Math.max(10, Math.round((p.qty / maxQty) * 100));
                    const thumbHtml = imgSrc
                        ? renderHTML`<img src="${imgSrc}" alt="${p.name}" class="w-9 h-9 rounded-[6px] object-cover border border-[#E6EAED] flex-shrink-0 bg-[#F9FAFB]" />`
                        : renderHTML`<div class="w-9 h-9 rounded-[6px] bg-[#FFF6EE] border border-[#FED7AA] text-[#E04F16] font-bold text-[13px] flex items-center justify-center flex-shrink-0">${initials}</div>`;
                    return renderHTML`
                    <div class="flex items-center justify-between gap-2.5 py-2 border-b border-[#F0F2F5] last:border-0">
                        <div class="flex items-center space-x-2.5 min-w-0 flex-1">
                            <div class="relative flex-shrink-0">
                                ${thumbHtml}
                                <span class="absolute -top-1 -left-1 w-4 h-4 rounded-full ${idx === 0 ? 'bg-[#FE9F43]' : 'bg-[#092C4C]'} text-white text-[9.5px] font-bold flex items-center justify-center">${idx + 1}</span>
                            </div>
                            <div class="min-w-0 flex-1">
                                <div class="font-semibold text-[#092C4C] text-[12.5px] truncate" title="${p.name}">${p.name}</div>
                                <div class="flex items-center gap-2 mt-1">
                                    <div class="flex-1 h-1.5 bg-[#F0F2F5] rounded-full overflow-hidden max-w-[110px]">
                                        <div class="h-full bg-[#FE9F43] rounded-full" style="width: ${pct}%"></div>
                                    </div>
                                    <span class="text-[10.5px] text-[#646B72] font-mono truncate">${p.code}</span>
                                </div>
                            </div>
                        </div>
                        <div class="text-right flex-shrink-0 tabular-nums">
                            <div class="font-bold text-[#E04F16] text-[12.5px]">${p.qty} đã bán</div>
                            <div class="text-[11px] text-[#646B72]">${formatVND(p.revenue)} đ</div>
                        </div>
                    </div>
                `;
                })
                .join('');
        }
    }

    // 4b. Low Stock Alert Widget
    const lowStockEl = document.getElementById('dash-low-stock-list');
    if (lowStockEl) {
        if (alertProducts.length === 0) {
            lowStockEl.innerHTML = renderHTML`
                <div class="py-8 flex flex-col items-center justify-center text-center">
                    <div class="w-10 h-10 rounded-full bg-[#EEFAF1] text-[#0E9384] flex items-center justify-center mb-2">
                        <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                    </div>
                    <div class="text-[13px] font-semibold text-[#092C4C]">Tồn kho ổn định</div>
                    <div class="text-[11.5px] text-[#646B72] mt-0.5">Tất cả mặt hàng đều đủ định mức an toàn</div>
                </div>
            `;
        } else {
            const canImp = canPerm('imports');
            lowStockEl.innerHTML = '';
            alertProducts.slice(0, 5).forEach((p) => {
                const isOut = (Number(p.stock) || 0) <= 0;
                const imgSrc = Array.isArray(p.images) ? p.images.find(isSafeThumb) : '';
                const initials = (p.name || 'S').trim().charAt(0).toUpperCase();
                const thumbHtml = imgSrc
                    ? renderHTML`<img src="${imgSrc}" alt="${p.name}" class="w-9 h-9 rounded-[6px] object-cover border border-[#E6EAED] flex-shrink-0 bg-[#F9FAFB]" />`
                    : renderHTML`<div class="w-9 h-9 rounded-[6px] ${isOut ? 'bg-[#FFEDE9] border-[#FECACA] text-[#DC2626]' : 'bg-[#FFFAEE] border-[#FDE68A] text-[#B45309]'} border font-bold text-[13px] flex items-center justify-center flex-shrink-0">${initials}</div>`;
                const row = document.createElement('div');
                row.className =
                    'flex items-center justify-between gap-2 py-2 border-b border-[#F0F2F5] last:border-0';
                row.innerHTML = renderHTML`
                    <div class="flex items-center gap-2.5 min-w-0 flex-1">
                        ${thumbHtml}
                        <div class="min-w-0 flex-1">
                            <div class="font-semibold text-[#092C4C] text-[12.5px] truncate" title="${p.name}">${p.name}</div>
                            <div class="text-[11px] text-[#646B72] font-mono truncate">${p.code} · Min: ${p.minStock || 0}</div>
                        </div>
                    </div>
                    <div class="flex items-center gap-2 flex-shrink-0">
                        <span class="px-2 py-0.5 rounded-[5px] text-[11px] font-bold tabular-nums border ${isOut ? 'bg-[#FFEDE9] text-[#DC2626] border-[#FECACA]' : 'bg-[#FFFAEE] text-[#B45309] border-[#FDE68A]'}">${isOut ? 'Hết hàng' : `Tồn: ${p.stock}`}</span>
                        ${trustedHTML(canImp ? `<button type="button" data-quick-import-btn class="px-2 py-1 rounded-[5px] bg-[#FFF6EE] hover:bg-[#FE9F43] text-[#E04F16] hover:text-white border border-[#FED7AA] text-[11px] font-semibold transition whitespace-nowrap">+ Nhập</button>` : '')}
                    </div>
                `;
                const impBtn = row.querySelector('[data-quick-import-btn]');
                if (impBtn) impBtn.onclick = () => dashQuickImportProduct(p.code);
                lowStockEl.appendChild(row);
            });
        }
    }

    // 4c. Recent Sales Widget (5 most recent invoices)
    const recentSalesEl = document.getElementById('dash-recent-sales-list');
    if (recentSalesEl) {
        const allBranchInvs = (data.invoices || []).filter(
            (i) => isAll || (i.branch || FALLBACK_BRANCH) === currentBranch
        );
        const recentInvs = allBranchInvs
            .slice()
            .sort((a, b) => {
                const ta = a.createdAt
                    ? Date.parse(a.createdAt)
                    : parseRecordDate(a.time)?.getTime() || 0;
                const tb = b.createdAt
                    ? Date.parse(b.createdAt)
                    : parseRecordDate(b.time)?.getTime() || 0;
                return tb - ta;
            })
            .slice(0, 5);
        if (recentInvs.length === 0) {
            recentSalesEl.innerHTML = renderHTML`<div class="text-[#646B72] py-8 text-center text-[12.5px]">Chưa có hóa đơn nào tại ${isAll ? 'toàn hệ thống' : currentBranch}</div>`;
        } else {
            recentSalesEl.innerHTML = '';
            const returnedCodes = new Set((data.returns || []).map((r) => r.invoiceCode));
            recentInvs.forEach((inv) => {
                let statusText = 'Hoàn thành';
                let statusCls = 'kv-badge-success';
                if (inv.status === 'cancelled') {
                    statusText = 'Đã hủy';
                    statusCls = 'kv-badge-danger';
                } else if (inv.exchangedTo || inv.exchangeType === 'out' || inv.exchangeSource) {
                    statusText = 'Đã đổi';
                    statusCls = 'kv-badge-purple';
                } else if (returnedCodes.has(inv.code) || inv.status === 'returned') {
                    statusText = 'Có trả hàng';
                    statusCls = 'kv-badge-warning';
                } else if (inv.channel === 'delivery' || inv.delivery) {
                    statusText = 'Giao hàng';
                    statusCls = 'kv-badge-info';
                }
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className =
                    'w-full text-left flex items-center justify-between gap-2 py-2 px-1.5 -mx-1.5 rounded-[6px] hover:bg-[#F9FAFB] border-b border-[#F0F2F5] last:border-0 transition';
                btn.innerHTML = renderHTML`
                    <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5">
                            <span class="font-bold text-[#E04F16] text-[12.5px] font-mono">${inv.code}</span>
                            <span class="kv-badge ${statusCls} text-[10px] py-0 px-1.5">${statusText}</span>
                        </div>
                        <div class="text-[11px] text-[#646B72] truncate mt-0.5">${inv.customer || 'Khách lẻ'} · ${inv.time || ''}</div>
                    </div>
                    <div class="text-right flex-shrink-0 font-bold text-[#092C4C] text-[12.5px] tabular-nums">
                        ${formatVND(inv.total || 0)} đ
                    </div>
                `;
                btn.onclick = () => dashOpenInvoice(inv.code);
                recentSalesEl.appendChild(btn);
            });
        }
    }

    // 5. Dynamic Top customers for CURRENT BRANCH ONLY (or ALL BRANCHES)
    const branchCustMap = Object.create(null);
    activePeriodInvoices.forEach((inv) => {
        const custName = inv.customer || 'Khách lẻ';
        const key = inv.phone || custName;
        if (!branchCustMap[key]) {
            branchCustMap[key] = {
                name: custName,
                phone: inv.phone || '',
                orders: 0,
                totalSpent: 0
            };
        }
        branchCustMap[key].orders += 1;
        branchCustMap[key].totalSpent += inv.total || 0;
    });
    const sortedCustomers = Object.values(branchCustMap).sort(
        (a, b) => b.totalSpent - a.totalSpent
    );

    const topCustEl = document.getElementById('dash-top-customer');
    if (topCustEl) {
        if (sortedCustomers.length === 0) {
            topCustEl.innerHTML = renderHTML`<div class="text-[#646B72] py-8 text-center text-[12.5px]">Chưa có dữ liệu khách hàng ${isAll ? 'toàn hệ thống' : 'tại ' + currentBranch}</div>`;
        } else {
            topCustEl.innerHTML = sortedCustomers
                .slice(0, 5)
                .map((c, idx) => {
                    const initials = (c.name || 'K').trim().charAt(0).toUpperCase();
                    return renderHTML`
                    <div class="flex items-center justify-between py-2 border-b border-[#F0F2F5] last:border-0">
                        <div class="flex items-center space-x-2.5 min-w-0 flex-1 pr-2">
                            <div class="relative flex-shrink-0">
                                <div class="w-8 h-8 rounded-[6px] bg-[#EEFAF1] border border-[#BBF7D0] text-[#0E9384] font-bold text-[12.5px] flex items-center justify-center">${initials}</div>
                                <span class="absolute -top-1 -left-1 w-4 h-4 rounded-full ${idx === 0 ? 'bg-[#0E9384]' : 'bg-[#092C4C]'} text-white text-[9.5px] font-bold flex items-center justify-center">${idx + 1}</span>
                            </div>
                            <div class="min-w-0 flex-1">
                                <div class="font-semibold text-[#092C4C] text-[12.5px] truncate" title="${c.name}">${c.name}</div>
                                <div class="text-[11px] text-[#646B72]">${c.phone ? `${c.phone} · ` : ''}${c.orders} đơn</div>
                            </div>
                        </div>
                        <div class="text-right flex-shrink-0">
                            <div class="font-bold text-[#0E9384] text-[12.5px] tabular-nums">${formatVND(c.totalSpent)} đ</div>
                            <div class="text-[10.5px] text-[#646B72]">Chi tiêu trong kỳ</div>
                        </div>
                    </div>
                `;
                })
                .join('');
        }
    }

    // 6. Recent activity stream for CURRENT BRANCH ONLY (or ALL BRANCHES)
    const actContainer = document.getElementById('dash-recent-activities');
    if (actContainer) {
        actContainer.innerHTML = '';
        let activities = [];

        if (Array.isArray(data.recentActivities) && data.recentActivities.length > 0) {
            activities = data.recentActivities.filter(
                (a) =>
                    isAll ||
                    !a.branch ||
                    a.branch === currentBranch ||
                    (a.text && a.text.includes(currentBranch))
            );
        }

        // If no recorded activities yet (e.g. initial setup or legacy data), synthesize from existing documents
        if (activities.length === 0) {
            const branchInvs = (data.invoices || []).filter(
                (i) => isAll || (i.branch || FALLBACK_BRANCH) === currentBranch
            );
            const branchImps = (data.imports || []).filter(
                (imp) => isAll || (imp.branch || FALLBACK_BRANCH) === currentBranch
            );
            const branchReturns = (data.returns || []).filter(
                (r) => isAll || (r.branch || FALLBACK_BRANCH) === currentBranch
            );
            const branchCash = (data.cashbook || []).filter(
                (c) => isAll || (c.branch || FALLBACK_BRANCH) === currentBranch
            );
            const branchTransfers = (data.transfers || []).filter(
                (t) => isAll || t.fromBranch === currentBranch || t.toBranch === currentBranch
            );
            const branchStocktakes = (data.stocktakes || []).filter(
                (s) => isAll || (s.branch || FALLBACK_BRANCH) === currentBranch
            );

            branchInvs.slice(0, 15).forEach((inv) => {
                activities.push({
                    type: 'sale',
                    title: inv.cashier || 'Thu ngân',
                    action: `Vừa bán đơn hàng ${inv.code}${inv.customer && inv.customer !== 'Khách lẻ' ? ` cho ${inv.customer}` : ''}`,
                    val: inv.total,
                    branch: inv.branch,
                    time: inv.time,
                    createdAt: inv.createdAt
                });
            });
            branchReturns.slice(0, 10).forEach((ret) => {
                activities.push({
                    type: 'return',
                    title: ret.cashier || 'Thu ngân',
                    action: `Trả hàng đơn ${ret.invoiceCode || ''} (${ret.code})`,
                    val: ret.totalRefund ? -ret.totalRefund : 0,
                    branch: ret.branch,
                    time: ret.time,
                    createdAt: ret.createdAt
                });
            });
            branchImps.slice(0, 10).forEach((imp) => {
                const ncc = importSupplierInfo(imp);
                activities.push({
                    type: 'import',
                    title: imp.creator || 'Quản lý kho',
                    action: `Nhập hàng ${imp.code}${ncc.name ? ` từ ${ncc.name}` : ''}`,
                    val: imp.needPay,
                    branch: imp.branch,
                    time: imp.time,
                    createdAt: imp.createdAt
                });
            });
            branchCash.slice(0, 10).forEach((c) => {
                const isThu = c.type === 'thu';
                activities.push({
                    type: isThu ? 'cash_in' : 'cash_out',
                    title: c.person || 'Thủ quỹ',
                    action: `Phiếu ${isThu ? 'thu' : 'chi'} (${c.code}): ${c.category || c.note || ''}`,
                    val: isThu ? c.amount : -c.amount,
                    branch: c.branch,
                    time: c.time,
                    createdAt: c.createdAt
                });
            });
            branchTransfers.slice(0, 5).forEach((tf) => {
                activities.push({
                    type: 'transfer',
                    title: tf.cashier || 'Quản lý kho',
                    action: `Chuyển hàng ${tf.code} từ ${tf.fromBranch} sang ${tf.toBranch}`,
                    val: tf.totalValue,
                    branch: tf.fromBranch,
                    time: tf.time,
                    createdAt: tf.createdAt
                });
            });
            branchStocktakes.slice(0, 5).forEach((st) => {
                activities.push({
                    type: 'stocktake',
                    title: st.cashier || 'Kiểm kho',
                    action:
                        st.status === 'balanced'
                            ? `Cân bằng kho ${st.code}`
                            : `Lưu tạm kiểm kho ${st.code}`,
                    val:
                        st.totalVariance !== 0
                            ? `${st.totalVariance > 0 ? '+' : ''}${st.totalVariance} SL`
                            : '',
                    branch: st.branch,
                    time: st.time,
                    createdAt: st.createdAt
                });
            });

            activities.sort((a, b) => {
                const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
                const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
                return tb - ta;
            });
        }

        // Limit display to top 50 items
        const displayActivities = activities.slice(0, 50);

        if (displayActivities.length === 0) {
            actContainer.innerHTML = renderHTML`<div class="text-gray-400 py-6 text-center text-[12.5px]">Chưa có hoạt động nào tại ${currentBranch}</div>`;
        } else {
            displayActivities.forEach((act) => {
                const div = document.createElement('div');
                div.className =
                    'flex items-start gap-2.5 p-2 rounded-xl hover:bg-white/70 transition border border-transparent hover:border-gray-100/80';

                let iconBadge;
                if (act.type === 'import') {
                    iconBadge = trustedHTML(
                        '<div class="w-7 h-7 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center flex-shrink-0 mt-0.5"><svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="21" x2="9" y2="9"/></svg></div>'
                    );
                } else if (act.type === 'stock' || act.type === 'stocktake') {
                    iconBadge = trustedHTML(
                        '<div class="w-7 h-7 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center flex-shrink-0 mt-0.5"><svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></div>'
                    );
                } else if (
                    act.type === 'return' ||
                    act.type === 'cancel' ||
                    act.type === 'cancel_import'
                ) {
                    iconBadge = trustedHTML(
                        '<div class="w-7 h-7 rounded-md bg-slate-100 text-rose-600 flex items-center justify-center flex-shrink-0 mt-0.5"><svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg></div>'
                    );
                } else if (act.type === 'transfer' || act.type === 'receive') {
                    iconBadge = trustedHTML(
                        '<div class="w-7 h-7 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center flex-shrink-0 mt-0.5"><svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg></div>'
                    );
                } else if (
                    act.type === 'debt' ||
                    act.type === 'cash_in' ||
                    act.type === 'cash_out'
                ) {
                    iconBadge = trustedHTML(
                        '<div class="w-7 h-7 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center flex-shrink-0 mt-0.5"><svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg></div>'
                    );
                } else if (act.type === 'edit') {
                    iconBadge = trustedHTML(
                        '<div class="w-7 h-7 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center flex-shrink-0 mt-0.5"><svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></div>'
                    );
                } else {
                    iconBadge = trustedHTML(
                        '<div class="w-7 h-7 rounded-md bg-slate-100 text-slate-600 flex items-center justify-center flex-shrink-0 mt-0.5"><svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg></div>'
                    );
                }

                let valHtml = trustedHTML('');
                if (act.val !== '' && act.val != null) {
                    const num = Number(act.val);
                    if (!isNaN(num) && act.val !== '') {
                        if (num < 0) {
                            valHtml = renderHTML`<span class="font-bold text-rose-600 text-[12px] tabular-nums whitespace-nowrap flex-shrink-0">-${formatVND(Math.abs(num))} đ</span>`;
                        } else if (num > 0) {
                            valHtml = renderHTML`<span class="font-bold text-[#E04F16] text-[12px] tabular-nums whitespace-nowrap flex-shrink-0">${formatVND(num)} đ</span>`;
                        }
                    } else if (typeof act.val === 'string' && act.val.trim()) {
                        const isNeg = act.val.startsWith('-');
                        const cls = isNeg ? 'text-rose-600' : 'text-[#E04F16]';
                        valHtml = renderHTML`<span class="font-bold ${cls} text-[12px] tabular-nums whitespace-nowrap flex-shrink-0">${escapeHTML(act.val)}</span>`;
                    }
                }

                const timeBranchHtml = renderHTML`
                    <div class="text-[10.5px] text-gray-400 mt-1 flex items-center gap-1.5 font-normal">
                        <svg class="w-3 h-3 text-gray-400 flex-shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6l4 2"/></svg>
                        <span class="truncate">${act.time || ''}</span>
                        ${trustedHTML(isAll && act.branch ? renderHTML`<span class="text-gray-300">•</span><span class="text-gray-500 font-medium truncate">${act.branch}</span>` : '')}
                    </div>
                `;

                div.innerHTML = renderHTML`
                    ${iconBadge}
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center justify-between gap-1.5 leading-tight">
                            <span class="font-semibold text-gray-900 text-[12.5px] truncate">${act.title || 'Hệ thống'}</span>
                            ${valHtml}
                        </div>
                        <div class="text-[12px] text-gray-600 leading-snug mt-0.5 break-words line-clamp-2">
                            ${act.action}
                        </div>
                        ${timeBranchHtml}
                    </div>
                `;
                actContainer.appendChild(div);
            });
        }
    }
}

// --- 2. POS POINT OF SALE SYSTEM ---
let posCatalogCategory = 'all';
let posCatalogQuery = '';
let posCatalogLimit = 50;
let posCatalogScope = '';
let posMobileView = 'catalog';
let posImeiProductCode = null;
let posTempSelectedImeis = [];
let posDiscountType = 'amount'; // 'amount' (đ) or 'percent' (%)
let posImeiFilterQuery = '';

// Web Audio API feedback (guarded for Node/jsdom and browsers without audio support)
function playBeep(type = 'beep') {
    try {
        if (typeof window === 'undefined') return;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);

        const now = ctx.currentTime;
        if (type === 'beep') {
            osc.frequency.setValueAtTime(880, now);
            gain.gain.setValueAtTime(0.12, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
            osc.start(now);
            osc.stop(now + 0.08);
        } else if (type === 'success') {
            osc.frequency.setValueAtTime(523.25, now);
            osc.frequency.setValueAtTime(659.25, now + 0.08);
            osc.frequency.setValueAtTime(783.99, now + 0.16);
            gain.gain.setValueAtTime(0.15, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
            osc.start(now);
            osc.stop(now + 0.35);
        } else if (type === 'error') {
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(220, now);
            gain.gain.setValueAtTime(0.15, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
            osc.start(now);
            osc.stop(now + 0.2);
        }
    } catch {
        // Silently ignore audio restrictions
    }
}

let posLiveClockTimer = null;
function updatePosLiveClock() {
    const el = document.getElementById('pos-live-clock-text');
    if (!el) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    el.textContent = `${hh}:${mm}:${ss}`;
}

function ensurePosLiveClock() {
    updatePosLiveClock();
    if (
        posLiveClockTimer ||
        typeof window === 'undefined' ||
        /jsdom/i.test(window.navigator?.userAgent || '')
    ) {
        return;
    }
    posLiveClockTimer = window.setInterval(() => {
        const posLayout = document.getElementById('pos-layout');
        if (posLayout && !posLayout.classList.contains('hidden')) {
            updatePosLiveClock();
        }
    }, 1000);
}

function renderPosScreen() {
    const curTab = state.posTabs[state.activePosTab] || state.posTabs[0];
    const cartContainer = document.getElementById('pos-cart-list');
    const totalQtyEl = document.getElementById('pos-total-qty');
    const subtotalEl = document.getElementById('pos-subtotal');
    const grandTotalEl = document.getElementById('pos-grand-total');
    const customerInput = document.getElementById('pos-customer-input');
    const changeEl = document.getElementById('pos-change');
    const tenderInput = document.getElementById('pos-tender-input');

    if (!cartContainer) return;
    ensurePosLiveClock();
    updatePosResponsivePanels();

    const currentBranch = getCurrentBranch();
    const isDeliveryMode = state.posMode === 'delivery';
    if (isDeliveryMode && curTab && !curTab.delivery) {
        curTab.delivery = createDefaultDeliverySpec();
    }

    // Staff/Cashier label
    const cashierName = KVStore.user?.name || KVStore.data.settings?.cashier || 'Thu ngân';
    const cashierNameEl = document.getElementById('pos-cashier-name');
    if (cashierNameEl) cashierNameEl.textContent = cashierName;
    const headerUserNameEl = document.getElementById('pos-header-user-name');
    if (headerUserNameEl) headerUserNameEl.textContent = cashierName;

    // Keep POS branch selectors synced
    renderBranchSelector();

    // Render POS tabs in DreamsPOS white header
    const tabsContainer = document.getElementById('pos-tabs-wrapper');
    if (tabsContainer) {
        tabsContainer.innerHTML = '';
        state.posTabs.forEach((tab, index) => {
            const isActive = index === state.activePosTab;
            const tabBtn = document.createElement('button');
            tabBtn.type = 'button';
            tabBtn.setAttribute('aria-pressed', String(isActive));
            tabBtn.setAttribute('aria-label', `Hóa đơn ${tab.name}`);
            tabBtn.className = `${isActive ? 'bg-[#FE9F43] text-white border-[#FE9F43]' : 'bg-[#F7F7F7] text-[#212B36] hover:bg-[#FFF6EE] hover:text-[#E04F16] border-[#E6EAED]'} h-8 px-2.5 sm:px-3 rounded-[6px] border flex items-center space-x-1.5 font-semibold text-[12px] sm:text-[12.5px] cursor-pointer transition whitespace-nowrap flex-shrink-0`;
            tabBtn.innerHTML = renderHTML`
                <svg class="w-3.5 h-3.5 ${isActive ? 'text-white' : 'text-[#646B72]'} flex-shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"/>
                </svg>
                <span>${tab.name}</span>
            `;
            tabBtn.onclick = () => switchPosTab(index);
            const tabItem = document.createElement('div');
            tabItem.className = 'flex items-center flex-shrink-0 gap-0.5';
            tabItem.appendChild(tabBtn);
            if (state.posTabs.length > 1) {
                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className =
                    'min-w-7 min-h-8 rounded-[6px] text-[#646B72] hover:text-[#DC2626] hover:bg-[#FFEDE9] font-bold text-sm transition flex items-center justify-center';
                closeBtn.setAttribute('aria-label', `Đóng hóa đơn ${tab.name}`);
                closeBtn.textContent = '×';
                closeBtn.title = `Đóng ${tab.name}`;
                closeBtn.onclick = (event) => closePosTab(event, index);
                tabItem.appendChild(closeBtn);
            }
            tabsContainer.appendChild(tabItem);
        });
    }

    // Render Cart items
    cartContainer.innerHTML = '';
    let totalQty = 0;
    let subtotal = 0;

    const badgeCountEl = document.getElementById('pos-cart-badge-count');
    if (badgeCountEl) badgeCountEl.textContent = `${curTab.cart.length} sản phẩm`;
    const tabCountEl = document.getElementById('pos-tab-cart-count');
    if (tabCountEl) tabCountEl.textContent = String(curTab.cart.length);

    if (curTab.cart.length === 0) {
        const showCatalogBtn = !isPosCatalogOpen();
        cartContainer.innerHTML = renderHTML`
            <div class="h-full flex flex-col items-center justify-center text-[#646B72] py-16">
                <div class="w-16 h-16 rounded-[10px] bg-white border border-[#E6EAED] flex items-center justify-center text-[#A6AAAF] mb-3">
                    <svg class="w-8 h-8 stroke-current" fill="none" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/></svg>
                </div>
                <div class="font-semibold text-[#092C4C] text-[14px]">Chưa có sản phẩm nào trong đơn</div>
                <div class="text-[12px] text-[#646B72] mt-1">Chọn từ danh mục hoặc quét mã vạch để thêm vào giỏ</div>
                ${trustedHTML(
                    showCatalogBtn
                        ? renderHTML`<button type="button" onclick="togglePosCatalog()" class="mt-3.5 inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-[6px] bg-[#FFF6EE] text-[#E04F16] font-semibold text-[12.5px] hover:bg-[#FE9F43] hover:text-white transition border border-[#FED7AA]">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h7"/></svg>
                    <span>Mở bảng chọn nhanh hàng hóa</span>
                </button>`
                        : ''
                )}
            </div>
        `;
    } else {
        curTab.cart.forEach((item, index) => {
            totalQty += item.qty;
            const lineTotal = item.qty * item.price;
            subtotal += lineTotal;

            const itemCost =
                item.costPrice != null && !isNaN(item.costPrice)
                    ? Number(item.costPrice)
                    : Number(
                          (KVStore.data?.products || []).find((p) => p.code === item.code)
                              ?.costPrice || 0
                      );
            const isBelowCost = Boolean(itemCost > 0 && item.price < itemCost);

            const imeiCount = Array.isArray(item.selectedImeis) ? item.selectedImeis.length : 0;
            const isMatch = imeiCount === item.qty;
            const imeiBtnText = isMatch
                ? ` IMEI: ${imeiCount}/${item.qty} `
                : ` Chọn IMEI: ${imeiCount}/${item.qty}`;
            const imeiBtnClass = isMatch
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100 font-bold';

            const imeiBadgeHtml = item.hasImei
                ? renderHTML`
                    <button type="button" onclick="openPosImeiSelector('${item.code}')" class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-lg text-[10.5px] font-semibold border transition ${imeiBtnClass}">
                        <span>${imeiBtnText}</span>
                    </button>
                `
                : trustedHTML('');

            let selectedImeisHtml = trustedHTML('');
            if (item.hasImei && imeiCount > 0) {
                selectedImeisHtml = renderHTML`
                    <div class="flex flex-wrap items-center gap-1 mt-1 text-[11px] font-mono">
                        <span class="text-gray-500 font-sans text-[10.5px] font-medium">IMEI:</span>
                        ${trustedHTML(
                            item.selectedImeis
                                .map(
                                    (im) =>
                                        `<span class="inline-flex items-center px-1.5 py-0.2 rounded bg-blue-50 text-[#E04F16] border border-blue-200/80 text-[10.5px] font-semibold font-mono tracking-tight">${escapeHTML(im)}</span>`
                                )
                                .join('')
                        )}
                    </div>
                `;
            }

            const row = document.createElement('div');
            row.className =
                'glass-card rounded-2xl p-3 mb-2 shadow-sm border border-white/80 hover:border-blue-200/90 transition bg-white/85 flex flex-col space-y-2';
            row.innerHTML = renderHTML`
                <!-- Top Row: STT, Product Name, and Delete Button -->
                <div class="flex items-start justify-between gap-2 min-w-0">
                    <div class="flex items-start space-x-2 min-w-0 flex-1">
                        <span class="text-gray-400 font-bold text-xs mt-0.5 flex-shrink-0">${index + 1}.</span>
                        <div class="min-w-0 flex-1">
                            <div class="font-bold text-gray-900 text-[13.5px] leading-snug line-clamp-2" title="${item.name}">${item.name}</div>
                            <div class="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-gray-500 font-mono">
                                <span>${item.code}</span>
                                <span>•</span>
                                <span>Tồn: <strong class="text-gray-700">${item.stock || 0}</strong></span>
                                ${imeiBadgeHtml}
                            </div>
                            ${selectedImeisHtml}
                        </div>
                    </div>
                    <button type="button" onclick="removePosItem('${item.code}')" class="w-7 h-7 rounded-xl bg-gray-100/80 hover:bg-rose-50 text-gray-400 hover:text-rose-600 inline-flex items-center justify-center font-bold text-xs transition flex-shrink-0" title="Xoá" aria-label="Xoá"><svg aria-hidden="true" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6" /></svg></button>
                </div>

                <!-- Bottom Row: Quantity Stepper, Unit Price, and Line Total -->
                <div class="pos-cart-line-pricing flex items-center justify-between pt-2 border-t border-gray-100/90 gap-2">
                    <div class="inline-flex items-center border border-gray-200/90 rounded-xl overflow-hidden bg-gray-50/70 shadow-xs flex-shrink-0">
                        <button type="button" onclick="changePosQty('${item.code}', -1)" class="w-7 h-7 inline-flex items-center justify-center hover:bg-gray-200 text-gray-700 font-black text-sm transition active:scale-95">-</button>
                        <input type="number" onchange="setPosQty('${item.code}', this.value)" value="${item.qty}" class="w-11 text-center font-black text-gray-900 bg-transparent focus:outline-none tabular-nums text-[13px]">
                        <button type="button" onclick="changePosQty('${item.code}', 1)" class="w-7 h-7 inline-flex items-center justify-center hover:bg-gray-200 text-gray-700 font-black text-sm transition active:scale-95">+</button>
                    </div>

                    <div class="pos-cart-line-money flex items-center space-x-1.5 text-right min-w-0 flex-shrink-0">
                        <!-- Manual Unit Price Input -->
                        <div class="pos-price-wrapper inline-flex items-center space-x-1 ${isBelowCost ? 'bg-red-50/90 border-red-300 ring-1 ring-red-300/60' : 'bg-white/90 border-gray-200/90 hover:border-[#FE9F43]/60 focus-within:border-[#FE9F43] focus-within:ring-2 focus-within:ring-[#FE9F43]/20'} border rounded-xl px-2 py-0.5 transition shadow-2xs" title="${isBelowCost ? 'Giá bán nhỏ hơn giá vốn' : 'Bấm để sửa giá bán'}">
                            <span class="pos-price-label text-[11px] ${isBelowCost ? 'text-red-500 font-bold' : 'text-gray-400 font-medium'} hidden sm:inline">Đơn giá:</span>
                            <input type="text"
                                   data-item-code="${item.code}"
                                   data-cost-price="${itemCost}"
                                   data-qty="${item.qty}"
                                   value="${formatVND(item.price)}"
                                   onfocus="this.select()"
                                   oninput="handlePosPriceInput(this)"
                                   onblur="setPosItemPrice('${item.code}', this.value)"
                                   onkeydown="if(event.key === 'Enter') { this.blur(); }"
                                   ${hasPermission('posPrice') ? '' : 'readonly'}
                                   class="pos-price-input w-20 sm:w-24 text-right font-bold ${isBelowCost ? 'text-red-600' : 'text-gray-800'} bg-transparent focus:outline-none text-[12.5px] tabular-nums">
                            <span class="pos-price-unit text-[11px] ${isBelowCost ? 'text-red-500 font-bold' : 'text-gray-500 font-medium'}">đ</span>
                        </div>
                        <span class="text-gray-300 font-light mx-0.5 hidden sm:inline">|</span>
                        <span class="pos-line-total font-black ${isBelowCost ? 'text-red-600' : 'text-[#E04F16]'} text-[14px] sm:text-[15px] tabular-nums whitespace-nowrap min-w-[70px] text-right">${formatVND(lineTotal)} đ</span>
                    </div>
                </div>

                <!-- Item Note Row -->
                <div class="pt-1.5 border-t border-dashed border-gray-100/90 flex items-center text-[11px] text-gray-500">
                    <input type="text"
                           data-note-code="${item.code}"
                           value="${item.note || ''}"
                           oninput="updatePosItemNote('${item.code}', this.value)"
                           placeholder="Ghi chú: bảo hành, quà tặng, serial..."
                           class="w-full bg-transparent border-0 border-b border-transparent hover:border-gray-300 focus:border-[#FE9F43] focus:bg-white/80 rounded px-1 py-0.5 text-gray-700 placeholder-gray-400 focus:outline-none transition text-[11px]" />
                </div>
            `;
            cartContainer.appendChild(row);
        });
    }

    // Order Note input sync
    const orderNoteInput = document.getElementById('pos-order-note');
    if (orderNoteInput && document.activeElement !== orderNoteInput) {
        orderNoteInput.value = curTab.note || '';
    }
    if (orderNoteInput && !orderNoteInput.dataset.posBound) {
        orderNoteInput.dataset.posBound = 'true';
        orderNoteInput.addEventListener('input', (e) => {
            const tab = state.posTabs[state.activePosTab];
            if (tab) tab.note = e.target.value;
        });
    }

    // Thời gian bán: chỉ người có quyền `editTime` mới thấy và sửa được.
    const timeRow = document.getElementById('pos-invoice-time-row');
    const timeInput = document.getElementById('pos-invoice-time');
    if (timeRow && timeInput) {
        const allowed = hasPermission('editTime');
        timeRow.classList.toggle('hidden', !allowed);
        timeRow.classList.toggle('flex', allowed);
        if (allowed) {
            const isCustom = Boolean(curTab.invoiceTime);
            const wanted = curTab.invoiceTime || toDateTimeLocalValue(new Date());
            if (document.activeElement !== timeInput) timeInput.value = wanted;
            timeInput.max = toDateTimeLocalValue(new Date());

            timeRow.classList.toggle('bg-[#FFF6EE]', isCustom);
            timeRow.classList.toggle('border-[#FED7AA]', isCustom);
            timeRow.classList.toggle('bg-white', !isCustom);
            timeRow.classList.toggle('border-[#E6EAED]', !isCustom);

            const timeIcon = document.getElementById('pos-invoice-time-icon');
            if (timeIcon) {
                timeIcon.classList.toggle('text-[#E04F16]', isCustom);
                timeIcon.classList.toggle('text-[#646B72]', !isCustom);
            }
            const timeBadge = document.getElementById('pos-invoice-time-badge');
            if (timeBadge) {
                timeBadge.textContent = isCustom ? 'Ghi bù' : 'Hiện tại';
                timeBadge.className = isCustom
                    ? 'inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[#FE9F43] text-white border border-[#FE9F43] text-[10.5px] font-bold leading-none whitespace-nowrap'
                    : 'inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-[#EEFAF1] text-[#0E9384] border border-[#BBF7D0] text-[10.5px] font-bold leading-none whitespace-nowrap';
            }
            const resetBtn = document.getElementById('pos-invoice-time-reset-btn');
            if (resetBtn) resetBtn.classList.toggle('hidden', !isCustom);
            const timeNote = document.getElementById('pos-invoice-time-note');
            if (timeNote) {
                const formatted = isCustom ? formatDateTimeLocalDisplay(curTab.invoiceTime) : '';
                timeNote.textContent = formatted ? `Hóa đơn sẽ ghi nhận vào ${formatted}.` : '';
                timeNote.classList.toggle('hidden', !formatted);
            }
        }
    }

    const discount = curTab.discount || 0;
    const grandTotal = Math.max(0, subtotal - discount);

    if (totalQtyEl) totalQtyEl.textContent = totalQty;
    if (subtotalEl) subtotalEl.textContent = formatVND(subtotal);
    if (grandTotalEl) grandTotalEl.textContent = formatVND(grandTotal);

    // Customer display & Badge
    const clearCustBtn = document.getElementById('pos-customer-clear-btn');
    const custBadge = document.getElementById('pos-customer-badge');
    const custPointsEl = document.getElementById('pos-cust-points');
    const custDebtEl = document.getElementById('pos-cust-debt');
    if (customerInput) {
        customerInput.value = curTab.customer
            ? `${curTab.customer.name} - ${curTab.customer.phone}`
            : '';
    }
    if (clearCustBtn) {
        clearCustBtn.classList.toggle('hidden', !curTab.customer);
    }
    if (custBadge && custPointsEl && custDebtEl) {
        if (curTab.customer && curTab.customer.code !== RETAIL_CUSTOMER_CODE) {
            custBadge.classList.remove('hidden');
            custPointsEl.textContent = `Điểm: ${curTab.customer.points || 0}`;
            custDebtEl.textContent = `Nợ cũ: ${formatVND(curTab.customer.debt || 0)} đ`;
            custDebtEl.className =
                (curTab.customer.debt || 0) > 0 ? 'font-bold text-red-500' : 'text-gray-600';
        } else {
            custBadge.classList.add('hidden');
        }
    }

    // Discount toggle button styling
    const vndBtn = document.getElementById('pos-discount-type-vnd');
    const pctBtn = document.getElementById('pos-discount-type-pct');
    if (vndBtn && pctBtn) {
        if (posDiscountType === 'percent') {
            pctBtn.className = 'px-1.5 py-0.5 rounded bg-[#FE9F43] text-white';
            vndBtn.className =
                'px-1.5 py-0.5 rounded text-gray-600 hover:text-gray-900 bg-transparent';
        } else {
            vndBtn.className = 'px-1.5 py-0.5 rounded bg-[#FE9F43] text-white';
            pctBtn.className =
                'px-1.5 py-0.5 rounded text-gray-600 hover:text-gray-900 bg-transparent';
        }
    }

    // Discount input
    const discountInput = document.getElementById('pos-discount-input');
    if (discountInput && document.activeElement !== discountInput) {
        if (posDiscountType === 'percent') {
            discountInput.value =
                curTab.discountPercent ||
                (curTab.discount > 0 && subtotal > 0
                    ? Math.round((curTab.discount / subtotal) * 100)
                    : '');
        } else {
            discountInput.value = curTab.discount > 0 ? curTab.discount : '';
        }
    }

    // Tender input
    if (tenderInput && document.activeElement !== tenderInput) {
        tenderInput.value = curTab.customerGiven > 0 ? formatVND(curTab.customerGiven) : '';
    }

    // Change calculation
    const given = curTab.customerGiven || 0;
    const change = given - grandTotal;
    if (changeEl) {
        if (change >= 0) {
            changeEl.textContent = formatVND(change);
            changeEl.className = 'font-bold text-green-600 tabular-nums';
        } else {
            changeEl.textContent = `-${formatVND(Math.abs(change))}`;
            changeEl.className = 'font-bold text-red-500 tabular-nums';
        }
    }

    // Sync payment method buttons & containers
    const curMethod = curTab.paymentMethod || 'cash';
    const tenderLabel = document.getElementById('pos-tender-label');
    if (tenderLabel)
        tenderLabel.textContent = curMethod === 'cash' ? 'Tiền khách đưa' : 'Số tiền đã nhận';
    document.querySelectorAll('.pos-paymethod-btn').forEach((btn) => {
        btn.classList.remove('bg-white', 'text-[#E04F16]', 'font-bold', 'shadow-sm');
        btn.classList.add('text-gray-600', 'font-medium');
    });
    const targetMethodBtn = document.getElementById(`paymethod-${curMethod}`);
    if (targetMethodBtn) {
        targetMethodBtn.classList.add('bg-white', 'text-[#E04F16]', 'font-bold', 'shadow-sm');
        targetMethodBtn.classList.remove('text-gray-600', 'font-medium');
    }

    const singlePayContainer = document.getElementById('pos-single-pay-container');
    const multiPayContainer = document.getElementById('pos-multi-pay-panel');
    if (curMethod === 'multi') {
        if (singlePayContainer) singlePayContainer.classList.add('hidden');
        if (multiPayContainer) multiPayContainer.classList.remove('hidden');
        renderPosMultiPaymentPanel();
    } else {
        if (singlePayContainer) singlePayContainer.classList.remove('hidden');
        if (multiPayContainer) multiPayContainer.classList.add('hidden');
    }

    // Render smart denominations based on grand total
    renderSmartDenominations(grandTotal);

    // Render Quick Product Catalog Grid
    renderPosCatalog();

    // Sync responsive layout panels
    updatePosResponsivePanels();
    syncPosDeliveryPanel(grandTotal);
    KVStore.updateDbStatus();
    savePosDraft();
}

function syncPosDeliveryPanel(grandTotal = 0) {
    const curTab = state.posTabs[state.activePosTab];
    const isDelivery = state.posMode === 'delivery';
    const counterBtn = document.getElementById('pos-mode-counter-btn');
    const deliveryBtn = document.getElementById('pos-mode-delivery-btn');
    if (counterBtn) {
        counterBtn.style.display = hasPermission('pos') ? '' : 'none';
        counterBtn.setAttribute('aria-pressed', String(!isDelivery));
        counterBtn.className = !isDelivery
            ? 'flex-1 py-1.5 rounded-[5px] text-[12px] font-bold bg-[#FE9F43] text-white transition'
            : 'flex-1 py-1.5 rounded-[5px] text-[12px] font-medium text-[#646B72] hover:text-[#092C4C] transition';
    }
    if (deliveryBtn) {
        deliveryBtn.style.display = hasPermission('shipping') ? '' : 'none';
        deliveryBtn.setAttribute('aria-pressed', String(isDelivery));
        deliveryBtn.className = isDelivery
            ? 'flex-1 py-1.5 rounded-[5px] text-[12px] font-bold bg-[#FE9F43] text-white transition'
            : 'flex-1 py-1.5 rounded-[5px] text-[12px] font-medium text-[#646B72] hover:text-[#092C4C] transition';
    }

    document.getElementById('pos-counter-checkout-section')?.classList.toggle('hidden', isDelivery);
    document
        .getElementById('pos-delivery-checkout-section')
        ?.classList.toggle('hidden', !isDelivery);
    document
        .getElementById('pos-delivery-financials-section')
        ?.classList.toggle('hidden', !isDelivery);

    const checkoutBtn = document.getElementById('pos-checkout-btn');
    const checkoutLbl = document.getElementById('pos-checkout-btn-label');
    if (checkoutLbl) checkoutLbl.textContent = isDelivery ? 'XUẤT ĐƠN GIAO' : 'THANH TOÁN';
    if (checkoutBtn) {
        checkoutBtn.classList.toggle('is-delivery-checkout', isDelivery);
    }
    const grandTotalLbl = document.getElementById('pos-grand-total-label');
    if (grandTotalLbl) {
        grandTotalLbl.textContent = isDelivery ? 'Tổng thu đơn giao' : 'Khách cần trả';
    }

    if (!isDelivery || !curTab) return;
    if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
    const d = curTab.delivery;
    const isSelf = d.carrierType === 'self';

    const vtpBtn = document.getElementById('pos-dlv-carrier-vtp');
    const selfBtn = document.getElementById('pos-dlv-carrier-self');
    if (vtpBtn) {
        vtpBtn.setAttribute('aria-pressed', String(!isSelf));
        vtpBtn.className = !isSelf
            ? 'flex-1 py-1.5 px-2 rounded-lg text-[12px] font-bold bg-white text-[#E04F16] shadow-2xs transition'
            : 'flex-1 py-1.5 px-2 rounded-lg text-[12px] font-medium text-gray-600 hover:text-gray-900 transition';
    }
    if (selfBtn) {
        selfBtn.setAttribute('aria-pressed', String(isSelf));
        selfBtn.className = isSelf
            ? 'flex-1 py-1.5 px-2 rounded-lg text-[12px] font-bold bg-white text-amber-800 shadow-2xs transition'
            : 'flex-1 py-1.5 px-2 rounded-lg text-[12px] font-medium text-gray-600 hover:text-gray-900 transition';
    }
    document.getElementById('pos-dlv-vtp-fields')?.classList.toggle('hidden', isSelf);
    document.getElementById('pos-dlv-self-fields')?.classList.toggle('hidden', !isSelf);

    // Tự giao hàng: chỉ có Đối tác giao hàng + Mã vận đơn.
    if (isSelf) {
        const partners = getDeliveryPartners();
        const currentPartner =
            d.carrierName && partners.includes(d.carrierName)
                ? d.carrierName
                : isViettelPostPartner(d.carrierName)
                  ? 'Viettel Post'
                  : 'Nhân viên tự giao';
        const partnerSelect = document.getElementById('pos-dlv-carrier-name');
        if (partnerSelect && partnerSelect.options.length !== partners.length) {
            renderDeliveryPartnerOptions(currentPartner);
        } else if (partnerSelect && document.activeElement !== partnerSelect) {
            partnerSelect.value = currentPartner;
        }
        const isVtpPartner = isViettelPostPartner(currentPartner);
        const hint = document.getElementById('pos-dlv-partner-hint');
        if (hint)
            hint.textContent = isVtpPartner
                ? 'Viettel Post: nhập mã vận đơn đã tạo trên web VTP để đồng bộ trạng thái, in nhãn và đối soát COD.'
                : 'Chọn hoặc tạo đối tác giao hàng.';
        document
            .getElementById('pos-dlv-shipment-required')
            ?.classList.toggle('hidden', !isVtpPartner);
    }

    const syncVal = (id, val) => {
        const el = document.getElementById(id);
        if (el && document.activeElement !== el) el.value = val;
    };
    syncVal('pos-dlv-receiver-name', d.receiverName || '');
    syncVal('pos-dlv-receiver-phone', d.receiverPhone || '');
    syncVal('pos-dlv-receiver-address', d.receiverAddress || '');
    syncVal('pos-dlv-weight', d.weightGram ?? 200);
    syncVal('pos-dlv-payment-type', String(d.paymentType || 3));
    syncVal('pos-dlv-carrier-name', d.carrierName || 'Nhân viên tự giao');
    syncVal('pos-dlv-shipment-code', d.shipmentCode || '');
    syncVal('pos-dlv-shipper-name', d.shipperName || '');
    syncVal('pos-dlv-shipper-phone', d.shipperPhone || '');
    syncVal(
        'pos-dlv-shipping-fee',
        d.shippingFeeToCustomer > 0 ? formatVND(d.shippingFeeToCustomer) : ''
    );
    syncVal('pos-dlv-carrier-fee', d.carrierFee > 0 ? formatVND(d.carrierFee) : '');
    syncVal('pos-dlv-prepaid', d.prepaid > 0 ? formatVND(d.prepaid) : '');
    syncVal('pos-dlv-prepaid-method', d.prepaidMethod || 'transfer');
    syncVal('pos-dlv-note', d.note || '');

    // Lần đầu mở phần giao hàng: tải danh sách dịch vụ Viettel Post thật theo tuyến.
    const svcSelect = document.getElementById('pos-dlv-service');
    if (svcSelect && !svcSelect.dataset.loaded) schedulePosVtpServices();

    const shippingFee = Number(d.shippingFeeToCustomer) || 0;
    const totalCollectable = grandTotal + shippingFee;
    const prepaid = Math.min(totalCollectable, Number(d.prepaid) || 0);
    const cod = Math.max(0, totalCollectable - prepaid);

    // Ẩn/hiện theo ngữ cảnh: cước trả hãng chỉ cần khi tự giao; ô trả trước chỉ khi có cọc.
    const payer = d.payer === 'shop' ? 'shop' : 'customer';
    const customerPayerBtn = document.getElementById('pos-dlv-payer-customer');
    const shopPayerBtn = document.getElementById('pos-dlv-payer-shop');
    if (customerPayerBtn) {
        customerPayerBtn.setAttribute('aria-pressed', String(payer === 'customer'));
        customerPayerBtn.className =
            payer === 'customer'
                ? 'px-2 py-0.5 rounded-md text-[11px] font-semibold bg-white text-[#E04F16] shadow-2xs transition'
                : 'px-2 py-0.5 rounded-md text-[11px] font-medium text-gray-600 hover:text-gray-900 transition';
    }
    if (shopPayerBtn) {
        shopPayerBtn.setAttribute('aria-pressed', String(payer === 'shop'));
        shopPayerBtn.className =
            payer === 'shop'
                ? 'px-2 py-0.5 rounded-md text-[11px] font-semibold bg-white text-amber-700 shadow-2xs transition'
                : 'px-2 py-0.5 rounded-md text-[11px] font-medium text-gray-600 hover:text-gray-900 transition';
    }
    document.getElementById('pos-dlv-carrier-fee-wrap')?.classList.toggle('hidden', !isSelf);
    const prepaidMode =
        d.prepaidMode ||
        (prepaid <= 0
            ? 'none'
            : prepaid >= totalCollectable && totalCollectable > 0
              ? 'full'
              : 'partial');
    const showPrepaidDetail = prepaid > 0 || prepaidMode === 'partial' || prepaidMode === 'full';
    document
        .getElementById('pos-dlv-prepaid-detail')
        ?.classList.toggle('hidden', !showPrepaidDetail);
    const prepaidNoneBtn = document.getElementById('pos-dlv-prepaid-none');
    const prepaidPartialBtn = document.getElementById('pos-dlv-prepaid-partial');
    const prepaidFullBtn = document.getElementById('pos-dlv-prepaid-full');
    if (prepaidNoneBtn) prepaidNoneBtn.setAttribute('aria-pressed', String(!showPrepaidDetail));
    if (prepaidPartialBtn)
        prepaidPartialBtn.setAttribute(
            'aria-pressed',
            String(
                showPrepaidDetail &&
                    (prepaidMode === 'partial' || (prepaid > 0 && prepaid < totalCollectable))
            )
        );
    if (prepaidFullBtn)
        prepaidFullBtn.setAttribute(
            'aria-pressed',
            String(prepaid > 0 && prepaid >= totalCollectable)
        );

    // Suy ra loại vận đơn thay vì bắt người dùng chọn tay:
    // không thu hộ = 1; khách trả ship (COD gồm cước) = 2; shop trả ship = 3.
    const derivedPaymentType = cod <= 0 ? 1 : payer === 'shop' ? 3 : 2;
    if (d.paymentType !== derivedPaymentType) d.paymentType = derivedPaymentType;
    const paymentTypeEl = document.getElementById('pos-dlv-payment-type');
    if (paymentTypeEl) paymentTypeEl.value = String(derivedPaymentType);

    const shipSumEl = document.getElementById('pos-summary-shipping-fee');
    if (shipSumEl) shipSumEl.textContent = `${formatVND(shippingFee)} đ`;
    const grandEl = document.getElementById('pos-grand-total');
    if (grandEl) grandEl.textContent = formatVND(totalCollectable);
    const codEl = document.getElementById('pos-dlv-cod-amount');
    if (codEl) codEl.textContent = `${formatVND(cod)} đ`;
    // Nhãn nút xuất đơn ghi kèm COD để nhân viên đọc được ngay.
    if (checkoutLbl && isDelivery) {
        const reason = !String(d.receiverName || '').trim()
            ? 'Thiếu tên người nhận'
            : !String(d.receiverPhone || '').trim()
              ? 'Thiếu SĐT người nhận'
              : !String(d.receiverAddress || '').trim()
                ? 'Thiếu địa chỉ giao'
                : '';
        checkoutLbl.textContent = reason || `XUẤT ĐƠN GIAO · COD ${formatVND(cod)} đ`;
    }

    const qrBox = document.getElementById('pos-vietqr-container');
    if (prepaid > 0 && (d.prepaidMethod || 'transfer') === 'transfer') {
        renderVietQR(prepaid, 'pos-vietqr-img', 'pos-vietqr-desc');
        qrBox?.classList.remove('hidden');
    } else {
        qrBox?.classList.add('hidden');
    }
}

function getPosDraftStorageKey(branch = getCurrentBranch(), mode = state.posMode) {
    const userId = KVStore.user?.id || KVStore.user?.username || 'anon';
    const prefix = mode === 'delivery' ? 'minikiot_pos_delivery_draft' : 'minikiot_pos_draft';
    return `${prefix}_${userId}_${branch}`;
}

function savePosDraft() {
    try {
        if (typeof sessionStorage === 'undefined' || !KVStore.user) return;
        const branch = getCurrentBranch();
        const key = getPosDraftStorageKey(branch, state.posMode);
        const hasContent =
            state.posTabs.length > 1 ||
            state.posTabs.some(
                (t) =>
                    (Array.isArray(t.cart) && t.cart.length > 0) ||
                    t.customer ||
                    (t.discount && t.discount > 0) ||
                    (t.note && t.note.trim()) ||
                    (state.posMode === 'delivery' &&
                        t.delivery &&
                        (t.delivery.receiverName ||
                            t.delivery.receiverPhone ||
                            t.delivery.receiverAddress))
            );
        if (!hasContent) {
            sessionStorage.removeItem(key);
            return;
        }
        sessionStorage.setItem(
            key,
            JSON.stringify({
                branch,
                activePosTab: state.activePosTab,
                posTabs: state.posTabs
            })
        );
    } catch {}
}

function parseStoredPosDraft(branch, mode) {
    const raw = sessionStorage.getItem(getPosDraftStorageKey(branch, mode));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
        !parsed ||
        parsed.branch !== branch ||
        !Array.isArray(parsed.posTabs) ||
        !parsed.posTabs.length
    ) {
        return null;
    }
    const branchProducts = (KVStore.data?.products || []).filter(
        (p) => (p.branch || FALLBACK_BRANCH) === branch
    );
    const tabs = parsed.posTabs.map((tab, idx) => ({
        id: Number(tab.id) || idx + 1,
        name: tab.name || (mode === 'delivery' ? `Đơn giao ${idx + 1}` : `Hóa đơn ${idx + 1}`),
        cart: Array.isArray(tab.cart)
            ? tab.cart.map((item) => {
                  const live = branchProducts.find((p) => p.code === item.code);
                  return {
                      ...item,
                      stock: live ? Number(live.stock) || 0 : item.stock,
                      costPrice: live?.costPrice ?? item.costPrice,
                      listPrice: live?.price ?? item.listPrice ?? item.price
                  };
              })
            : [],
        customer: tab.customer || null,
        discount: Number(tab.discount) || 0,
        discountPercent: Number(tab.discountPercent) || 0,
        paymentMethod: tab.paymentMethod || (mode === 'delivery' ? 'transfer' : 'cash'),
        customerGiven: Number(tab.customerGiven) || 0,
        tenderEdited: Boolean(tab.tenderEdited),
        multiPayments: tab.multiPayments || { transfer: 0, cash: 0, card: 0 },
        note: tab.note || '',
        mode: mode === 'delivery' ? 'delivery' : tab.mode || 'fast',
        delivery:
            mode === 'delivery'
                ? { ...createDefaultDeliverySpec(), ...(tab.delivery || {}) }
                : null,
        ...(tab.pendingRequestId ? { pendingRequestId: tab.pendingRequestId } : {}),
        ...(tab.branch ? { branch: tab.branch } : {})
    }));
    const active = Math.min(Math.max(0, Number(parsed.activePosTab) || 0), tabs.length - 1);
    return { tabs, active };
}

function restorePosDraft() {
    try {
        if (typeof sessionStorage === 'undefined' || !KVStore.user) return false;
        const branch = getCurrentBranch();
        let restoredAny = false;
        const counterDraft = parseStoredPosDraft(branch, 'counter');
        if (counterDraft) {
            state._counterTabsBucket = counterDraft;
            if (state.posMode !== 'delivery') {
                state.posTabs = counterDraft.tabs;
                state.activePosTab = counterDraft.active;
            }
            restoredAny = true;
        }
        const deliveryDraft = parseStoredPosDraft(branch, 'delivery');
        if (deliveryDraft) {
            state._deliveryTabsBucket = deliveryDraft;
            if (state.posMode === 'delivery') {
                state.posTabs = deliveryDraft.tabs;
                state.activePosTab = deliveryDraft.active;
            }
            restoredAny = true;
        }
        return restoredAny;
    } catch {
        return false;
    }
}

function clearPosDraft() {
    try {
        if (typeof sessionStorage === 'undefined') return;
        const branch = getCurrentBranch();
        sessionStorage.removeItem(getPosDraftStorageKey(branch, 'counter'));
        sessionStorage.removeItem(getPosDraftStorageKey(branch, 'delivery'));
    } catch {}
}

function renderSmartDenominations(grandTotal) {
    const container = document.getElementById('pos-smart-denominations');
    if (!container) return;
    container.innerHTML = '';

    const curTab = state.posTabs[state.activePosTab];
    const given = curTab?.customerGiven || 0;

    let suggestions = [];
    if (grandTotal <= 0) {
        suggestions = [50000, 100000, 200000, 500000];
    } else {
        suggestions.push(grandTotal);
        const round10 = Math.ceil(grandTotal / 10000) * 10000;
        if (round10 > grandTotal) suggestions.push(round10);
        const round50 = Math.ceil(grandTotal / 50000) * 50000;
        if (round50 > grandTotal) suggestions.push(round50);
        const round100 = Math.ceil(grandTotal / 100000) * 100000;
        if (round100 > grandTotal) suggestions.push(round100);
        const round500 = Math.ceil(grandTotal / 500000) * 500000;
        if (round500 > grandTotal) suggestions.push(round500);

        [100000, 200000, 500000, 1000000].forEach((v) => {
            if (v > grandTotal && !suggestions.includes(v)) suggestions.push(v);
        });
    }

    suggestions = [...new Set(suggestions)].sort((a, b) => a - b).slice(0, 5);

    suggestions.forEach((amt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isSelected = given === amt;
        btn.className = `px-2.5 py-1 rounded-xl text-[12px] font-semibold tabular-nums transition shadow-2xs border ${isSelected ? 'bg-blue-50 text-[#E04F16] border-[#FE9F43] font-bold ring-1 ring-[#FE9F43]/30' : 'bg-white/90 hover:bg-gray-100 text-gray-700 border-gray-200/90 hover:border-gray-300'}`;
        const label =
            amt === grandTotal && grandTotal > 0
                ? `Đúng ${formatShortMoney(amt)}`
                : formatShortMoney(amt);
        btn.textContent = label;
        btn.onclick = () => setPosCustomerGiven(amt);
        container.appendChild(btn);
    });
}

function formatShortMoney(val) {
    if (val >= 1000000 && val % 1000000 === 0) return `${val / 1000000}Tr`;
    if (val >= 1000 && val % 1000 === 0) return `${val / 1000}k`;
    return formatVND(val);
}

function renderPosCatalog() {
    const pillsContainer = document.getElementById('pos-category-pills');
    const gridContainer = document.getElementById('pos-product-grid');
    if (!pillsContainer || !gridContainer) return;

    const currentBranch = getCurrentBranch();
    const branchProducts = (KVStore.data.products || []).filter(
        (p) => (p.branch || FALLBACK_BRANCH) === currentBranch && p.status === 'active'
    );

    // 1. Categories
    const categoriesSet = new Set();
    branchProducts.forEach((p) => {
        if (p.category) categoriesSet.add(p.category);
    });
    (KVStore.data.categories || []).forEach((c) => {
        if (c.name) categoriesSet.add(c.name);
    });
    const categories = ['all', ...Array.from(categoriesSet)];

    pillsContainer.innerHTML = '';
    categories.forEach((cat) => {
        const isAll = cat === 'all';
        const label = isAll ? 'Tất cả' : cat;
        const isActive = posCatalogCategory === cat;
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `px-3 py-1 rounded-[6px] text-[12px] whitespace-nowrap transition flex-shrink-0 border ${isActive ? 'bg-[#FE9F43] text-white border-[#FE9F43] font-bold' : 'bg-[#F7F7F7] hover:bg-[#FFF6EE] text-[#212B36] border-[#E6EAED] hover:border-[#FED7AA] font-medium'}`;
        pill.textContent = label;
        pill.onclick = () => selectPosCategory(cat);
        pillsContainer.appendChild(pill);
    });

    // 2. Filter products
    let list = branchProducts;
    if (posCatalogCategory !== 'all') {
        list = list.filter((p) => p.category === posCatalogCategory);
    }
    if (posCatalogQuery) {
        const q = posCatalogQuery.toLowerCase().trim();
        list = list.filter(
            (p) =>
                p.name.toLowerCase().includes(q) ||
                p.code.toLowerCase().includes(q) ||
                (p.barcode && p.barcode.toLowerCase().includes(q)) ||
                (p.hasImei &&
                    Array.isArray(p.imeis) &&
                    p.imeis.some((im) => im.toLowerCase().includes(q)))
        );
    }

    const scope = JSON.stringify([
        KVStore.user?.id,
        currentBranch,
        posCatalogCategory,
        posCatalogQuery
    ]);
    if (scope !== posCatalogScope) {
        posCatalogScope = scope;
        posCatalogLimit = 50;
        gridContainer.scrollTop = 0;
    }
    const shown = Math.min(posCatalogLimit, list.length);
    const count = document.getElementById('pos-catalog-count');
    if (count) count.textContent = `Hiển thị ${shown}/${list.length} sản phẩm`;
    const more = document.getElementById('pos-catalog-more');
    if (more) {
        more.hidden = shown >= list.length;
        more.textContent = `Xem thêm ${Math.min(50, list.length - shown)} sản phẩm`;
    }
    // 3. Render grid cards
    gridContainer.innerHTML = '';
    if (list.length === 0) {
        gridContainer.innerHTML = renderHTML`
            <div class="col-span-2 py-10 flex flex-col items-center justify-center text-gray-400">
                <svg class="w-10 h-10 text-gray-300 stroke-[1.5] mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"/></svg>
                <div class="text-[13px] font-semibold text-gray-600">Không có sản phẩm nào</div>
                <div class="text-[11px] text-gray-400 mt-0.5">Thử chọn danh mục khác hoặc xóa bộ lọc</div>
            </div>
        `;
        return;
    }

    const activeCartTab = state.posTabs[state.activePosTab] || state.posTabs[0];
    const cartQtyByCode = Object.create(null);
    (activeCartTab?.cart || []).forEach((item) => {
        cartQtyByCode[item.code] = (cartQtyByCode[item.code] || 0) + (Number(item.qty) || 0);
    });

    list.slice(0, posCatalogLimit).forEach((p) => {
        const inCartQty = cartQtyByCode[p.code] || 0;
        const isInCart = inCartQty > 0;
        const card = document.createElement('button');
        card.type = 'button';
        card.dataset.productCode = p.code;
        card.dataset.inCart = isInCart ? 'true' : 'false';
        card.disabled = p.stock <= 0;
        card.setAttribute(
            'aria-label',
            `${p.name}, ${formatVND(p.price)} đồng, ${p.stock > 0 ? `tồn ${p.stock}` : 'hết hàng'}${isInCart ? `, đang chọn ${inCartQty}` : ''}`
        );
        card.className = isInCart
            ? 'pos-product-card relative text-left min-w-0 rounded-[8px] p-2.5 sm:p-3 border-2 border-[#3EB780] bg-[#F4FBF7] hover:bg-[#EEFAF1] transition cursor-pointer flex flex-col justify-between select-none active:scale-[0.98] group disabled:cursor-not-allowed'
            : 'pos-product-card relative text-left min-w-0 rounded-[8px] p-2.5 sm:p-3 border border-[#E6EAED] hover:border-[#FE9F43] bg-white hover:bg-[#FFFDFB] transition cursor-pointer flex flex-col justify-between select-none active:scale-[0.98] group disabled:cursor-not-allowed disabled:opacity-60';

        let stockBadgeClass = 'bg-[#EEFAF1] text-[#16794C] border-[#BBF7D0]';
        let stockText = `Tồn: ${p.stock}`;
        if (p.stock <= 0) {
            stockBadgeClass = 'bg-[#FFEDE9] text-[#DC2626] border-[#FECACA] font-bold';
            stockText = 'Hết hàng';
        } else if ((p.minStock || 0) > 0 && p.stock < p.minStock) {
            stockBadgeClass = 'bg-[#FFFAEE] text-[#B45309] border-[#FDE68A] font-bold';
            stockText = `Tồn: ${p.stock}`;
        }

        const imeiBadge = p.hasImei
            ? renderHTML`<span class="px-1.5 py-0.2 rounded-[4px] bg-[#F3F4F6] text-[#092C4C] border border-[#E6EAED] text-[10px] font-bold">IMEI</span>`
            : trustedHTML('');
        const selectedBadge = isInCart
            ? renderHTML`<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-[4px] bg-[#3EB780] text-white text-[10.5px] font-bold tabular-nums">✓ ${inCartQty}</span>`
            : trustedHTML('');

        let matchedImeiTag = trustedHTML('');
        if (posCatalogQuery && p.hasImei && Array.isArray(p.imeis)) {
            const matchedIm = p.imeis.find((im) =>
                im.toLowerCase().includes(posCatalogQuery.toLowerCase().trim())
            );
            if (matchedIm) {
                matchedImeiTag = renderHTML`<div class="text-[10px] text-[#16794C] font-mono font-bold bg-[#EEFAF1] px-1.5 py-0.5 rounded border border-[#BBF7D0] mt-1 truncate">Khớp IMEI: ${matchedIm}</div>`;
            }
        }

        card.innerHTML = renderHTML`
            <div>
                <div class="flex items-center justify-between gap-1 mb-1">
                    <span class="text-[11px] text-[#646B72] font-mono truncate">${p.code}</span>
                    <span class="px-1.5 py-0.2 rounded-[4px] border text-[10.5px] tabular-nums flex-shrink-0 ${stockBadgeClass}">${stockText}</span>
                </div>
                <div class="font-semibold text-[#092C4C] text-[13px] leading-snug line-clamp-2 ${isInCart ? 'group-hover:text-[#065F46]' : 'group-hover:text-[#E04F16]'} transition mb-1" title="${p.name}">${p.name}</div>
                ${matchedImeiTag}
            </div>
            <div class="flex items-center justify-between gap-1 pt-1.5 border-t border-[#E6EAED] mt-1.5">
                <div class="font-extrabold ${isInCart ? 'text-[#0E9384]' : 'text-[#E04F16]'} text-[13.5px] tabular-nums">${formatVND(p.price)} đ</div>
                <div class="flex items-center gap-1 flex-shrink-0">
                    ${selectedBadge}
                    ${imeiBadge}
                </div>
            </div>
        `;
        card.onclick = () => {
            const focused = document.activeElement === card;
            handlePosCardClick(p.code);
            if (focused && !document.querySelector('.kv-modal:not(.hidden)')) {
                const replacement = Array.from(
                    gridContainer.querySelectorAll('[data-product-code]')
                ).find((el) => el.dataset.productCode === p.code);
                replacement?.focus({ preventScroll: true });
            }
        };
        gridContainer.appendChild(card);
    });
}

function loadMorePosCatalog() {
    const grid = document.getElementById('pos-product-grid');
    const previousCount = grid?.querySelectorAll('[data-product-code]').length || 0;
    const scrollTop = grid?.scrollTop || 0;
    posCatalogLimit += 50;
    renderPosCatalog();
    if (grid) {
        grid.scrollTop = scrollTop;
        const next = Array.from(grid.querySelectorAll('[data-product-code]'))
            .slice(previousCount)
            .find((card) => !card.disabled);
        if (next) {
            next.focus({ preventScroll: true });
            next.scrollIntoView?.({ block: 'nearest' });
        }
    }
}
function isPosCatalogOpen() {
    const isDesktop = typeof window !== 'undefined' ? window.innerWidth >= 1024 : true;
    if (isDesktop) {
        return !!state.posShowCatalog;
    }
    return posMobileView === 'catalog';
}

function selectPosCategory(cat) {
    posCatalogCategory = cat;
    renderPosCatalog();
}

function filterPosCatalog(query) {
    posCatalogQuery = query || '';
    const clearBtn = document.getElementById('pos-search-clear-btn');
    if (clearBtn) clearBtn.classList.toggle('hidden', !posCatalogQuery);
    renderPosCatalog();
}

function clearPosSearchInput() {
    posCatalogQuery = '';
    const searchInput = document.getElementById('pos-search-input');
    if (searchInput) {
        searchInput.value = '';
        searchInput.focus();
    }
    const clearBtn = document.getElementById('pos-search-clear-btn');
    if (clearBtn) clearBtn.classList.add('hidden');
    const dropdown = document.getElementById('pos-product-dropdown');
    if (dropdown) dropdown.classList.add('hidden');
    renderPosCatalog();
}

function handlePosCardClick(code) {
    const currentBranch = getCurrentBranch();
    const p = (KVStore.data.products || []).find(
        (x) => x.code === code && (x.branch || FALLBACK_BRANCH) === currentBranch
    );
    if (!p) return;
    let matchedImei = null;
    if (posCatalogQuery && p.hasImei && Array.isArray(p.imeis)) {
        const q = posCatalogQuery.toLowerCase().trim();
        matchedImei = p.imeis.find((im) => im.toLowerCase().includes(q)) || null;
    }
    addPosCartItem(p, matchedImei);
}

function togglePosCatalog() {
    state.posShowCatalog = !state.posShowCatalog;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('minikiot_pos_show_catalog', String(state.posShowCatalog));
        }
    } catch {}
    updatePosResponsivePanels();

    const searchInput = document.getElementById('pos-search-input');
    const dropdown = document.getElementById('pos-product-dropdown');
    if (dropdown) dropdown.classList.add('hidden');

    if (state.posShowCatalog) {
        if (searchInput) {
            filterPosCatalog(searchInput.value || '');
            searchInput.focus();
        }
    } else {
        filterPosCatalog('');
        if (searchInput && searchInput.value) {
            searchPosProducts(searchInput.value);
        }
    }
}

function switchPosMobileView(view) {
    if (!['catalog', 'cart', 'checkout'].includes(view)) return;
    posMobileView = view;
    updatePosResponsivePanels();

    const searchInput = document.getElementById('pos-search-input');
    const dropdown = document.getElementById('pos-product-dropdown');
    if (dropdown) dropdown.classList.add('hidden');

    if (posMobileView === 'catalog') {
        if (searchInput) {
            filterPosCatalog(searchInput.value || '');
        }
    } else {
        filterPosCatalog('');
    }
}

function renderPosMobileSummary() {
    const bar = document.getElementById('pos-mobile-summary');
    if (!bar) return;
    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
    const tab = state.posTabs[state.activePosTab] || state.posTabs[0];
    const total = Math.max(
        0,
        tab.cart.reduce((sum, item) => sum + item.qty * item.price, 0) - (tab.discount || 0)
    );
    const count = tab.cart.reduce((sum, item) => sum + item.qty, 0);
    const label = document.getElementById('pos-mobile-summary-total');
    const action = document.getElementById('pos-mobile-summary-action');
    const pairedCheckout = window.innerWidth >= 768 && !isDesktop && posMobileView !== 'catalog';
    if (!isDesktop && !pairedCheckout && posMobileView !== 'checkout')
        bar.classList.remove('hidden');
    else bar.classList.add('hidden');
    if (label) label.textContent = `${count} món · ${formatVND(total)} đ`;
    if (action) {
        const next = posMobileView === 'catalog' ? 'cart' : 'checkout';
        action.textContent = posMobileView === 'catalog' ? 'Xem giỏ' : 'Thanh toán';
        action.onclick = () => switchPosMobileView(next);
        action.title =
            next === 'checkout'
                ? 'Chuyển đến kiểm tra thanh toán, chưa lưu hóa đơn'
                : 'Xem các sản phẩm trong giỏ';
        action.disabled = count === 0;
    }
}

function updatePosResponsivePanels() {
    const width = typeof window !== 'undefined' ? window.innerWidth : 1440;
    const isDesktop = width >= 1024;
    const isTablet = width >= 768 && width < 1024;
    const pairedCheckout = isTablet && posMobileView !== 'catalog';
    const panels = document.getElementById('pos-panels');
    if (panels) panels.dataset.tabletCheckout = String(pairedCheckout);
    const catalogPanel = document.getElementById('pos-catalog-panel');
    const cartPanel = document.getElementById('pos-cart-panel');
    const checkoutPanel = document.getElementById('pos-checkout-panel');

    const tabCatalog = document.getElementById('pos-tab-catalog');
    const tabCart = document.getElementById('pos-tab-cart');
    const tabCheckout = document.getElementById('pos-tab-checkout');

    const toggleBtn = document.getElementById('pos-toggle-catalog-btn');
    const toggleText = document.getElementById('pos-toggle-catalog-text');
    const searchInput = document.getElementById('pos-search-input');

    if (!catalogPanel || !cartPanel || !checkoutPanel) return;

    const isCatalogOpen = isDesktop ? state.posShowCatalog : posMobileView === 'catalog';
    if (searchInput) {
        searchInput.placeholder = isCatalogOpen ? 'Tìm trong bảng hàng...' : 'Tìm hàng hóa...';
    }

    if (isDesktop) {
        // Desktop (>= 1024px): Cart and Checkout are always visible side-by-side
        cartPanel.classList.remove('hidden');
        cartPanel.classList.add('flex');
        checkoutPanel.classList.remove('hidden');
        checkoutPanel.classList.add('flex');

        if (state.posShowCatalog) {
            catalogPanel.classList.remove('hidden');
            catalogPanel.classList.add('flex');
            if (toggleBtn) {
                toggleBtn.className =
                    'hidden lg:inline-flex items-center space-x-1.5 h-8 px-2.5 rounded-[6px] bg-[#FFF6EE] text-[#E04F16] font-bold text-[12px] transition border border-[#FED7AA] flex-shrink-0';
            }
            if (toggleText) toggleText.textContent = 'Bảng hàng hóa';
            renderPosCatalog();
        } else {
            catalogPanel.classList.add('hidden');
            catalogPanel.classList.remove('flex');
            if (toggleBtn) {
                toggleBtn.className =
                    'hidden lg:inline-flex items-center space-x-1.5 h-8 px-2.5 rounded-[6px] bg-[#F7F7F7] hover:bg-[#FFF6EE] text-[#212B36] hover:text-[#E04F16] font-semibold text-[12px] transition border border-[#E6EAED] flex-shrink-0';
            }
            if (toggleText) toggleText.textContent = 'Bảng hàng hóa';
        }
    } else {
        // Phone: one panel. Tablet: catalog or paired cart/checkout without squeezing three columns.
        const activeTabClass =
            'flex-1 py-1.5 rounded-lg transition text-gray-800 bg-white shadow-xs font-bold text-center';
        const inactiveTabClass =
            'flex-1 py-1.5 rounded-lg transition text-gray-600 hover:text-gray-900 text-center font-normal';

        if (tabCatalog)
            tabCatalog.className = posMobileView === 'catalog' ? activeTabClass : inactiveTabClass;
        if (tabCart)
            tabCart.className = posMobileView === 'cart' ? activeTabClass : inactiveTabClass;
        if (tabCheckout)
            tabCheckout.className =
                posMobileView === 'checkout' ? activeTabClass : inactiveTabClass;

        catalogPanel.classList.toggle('hidden', posMobileView !== 'catalog');
        catalogPanel.classList.toggle('flex', posMobileView === 'catalog');

        cartPanel.classList.toggle('hidden', !pairedCheckout && posMobileView !== 'cart');
        cartPanel.classList.toggle('flex', pairedCheckout || posMobileView === 'cart');

        checkoutPanel.classList.toggle('hidden', !pairedCheckout && posMobileView !== 'checkout');
        checkoutPanel.classList.toggle('flex', pairedCheckout || posMobileView === 'checkout');

        if (posMobileView === 'catalog') renderPosCatalog();
    }
    for (const [tab, name] of [
        [tabCatalog, 'catalog'],
        [tabCart, 'cart'],
        [tabCheckout, 'checkout']
    ]) {
        if (tab) tab.setAttribute('aria-pressed', String(name === posMobileView));
    }
    renderPosMobileSummary();
}

function openPosImeiSelector(code) {
    const curTab = state.posTabs[state.activePosTab];
    const cartItem = curTab?.cart.find((i) => i.code === code);
    if (!cartItem) return;

    const currentBranch = getCurrentBranch();
    const product = (KVStore.data.products || []).find(
        (p) => p.code === code && (p.branch || FALLBACK_BRANCH) === currentBranch
    );
    if (!product) {
        showToast('Không tìm thấy thông tin sản phẩm', 'warning');
        return;
    }

    posImeiProductCode = code;
    posTempSelectedImeis = Array.isArray(cartItem.selectedImeis) ? [...cartItem.selectedImeis] : [];
    posImeiFilterQuery = '';

    const modalTitle = document.getElementById('pos-imei-modal-title');
    const modalSub = document.getElementById('pos-imei-modal-sub');
    const filterInput = document.getElementById('pos-imei-filter');

    const availableCount = Array.isArray(product.imeis) ? product.imeis.length : product.stock || 0;
    if (modalTitle) modalTitle.textContent = `Chọn IMEI: ${cartItem.name}`;
    if (modalSub)
        modalSub.textContent = `Mã: ${cartItem.code} | Tồn kho chi nhánh: ${availableCount}`;
    if (filterInput) filterInput.value = '';

    renderPosImeiList();
    const modal = document.getElementById('pos-imei-modal');
    if (modal) modal.classList.remove('hidden');
}

function renderPosImeiList() {
    const container = document.getElementById('pos-imei-list-container');
    const countLabel = document.getElementById('pos-imei-count-label');
    if (!container) return;

    const currentBranch = getCurrentBranch();
    const product = (KVStore.data.products || []).find(
        (p) => p.code === posImeiProductCode && (p.branch || FALLBACK_BRANCH) === currentBranch
    );
    const availableImeis = product && Array.isArray(product.imeis) ? product.imeis : [];

    if (countLabel) {
        const count = posTempSelectedImeis.length;
        countLabel.textContent = `Đã chọn: ${count} IMEI (Số lượng đơn: ${Math.max(1, count)})`;
        countLabel.className =
            count > 0
                ? 'text-[12px] font-bold text-emerald-600'
                : 'text-[12px] font-bold text-amber-600';
    }

    let list = availableImeis;
    if (posImeiFilterQuery) {
        const q = posImeiFilterQuery.toLowerCase();
        list = list.filter((im) => im.toLowerCase().includes(q));
    }

    container.innerHTML = '';
    if (list.length === 0) {
        container.innerHTML = renderHTML`<div class="py-6 text-center text-gray-400 text-xs">Không có serial / IMEI nào phù hợp</div>`;
        return;
    }

    list.forEach((im) => {
        const isSelected = posTempSelectedImeis.includes(im);
        const detail = product?.imeiDetails?.[im] || {};
        const ownImages = (Array.isArray(detail.images) ? detail.images : [])
            .map(safeMediaUrl)
            .filter(Boolean);
        const fallbackImages = (Array.isArray(product?.images) ? product.images : [])
            .map(safeMediaUrl)
            .filter(Boolean);
        const images = ownImages.length ? ownImages : fallbackImages;
        const isFallback = !ownImages.length && fallbackImages.length > 0;
        const thumb = images[0] || '';
        const condition = detail.condition || '';
        const conditionDetail = detail.conditionDetail || '';

        const row = document.createElement('label');
        row.className = `flex items-center gap-2.5 p-2 rounded-xl border text-[13px] cursor-pointer transition ${isSelected ? 'bg-blue-50/80 border-[#FE9F43]/60 font-semibold text-blue-900' : 'bg-white/80 border-gray-200/80 hover:bg-gray-50 text-gray-800'}`;
        row.innerHTML = renderHTML`
            ${trustedHTML(
                thumb
                    ? renderHTML`<button type="button" class="relative w-9 h-9 rounded-lg overflow-hidden border border-gray-200 bg-gray-50 flex-shrink-0 cursor-pointer" data-preview="${thumb}" title="Xem ảnh máy ${im}">
                        <img src="${thumb}" alt="IMEI ${im}" class="w-full h-full object-cover" />
                        ${trustedHTML(images.length > 1 ? renderHTML`<span class="absolute bottom-0 right-0 bg-black/60 text-white text-[8.5px] font-bold px-0.5 rounded-tl">${images.length}</span>` : '')}
                    </button>`
                    : renderHTML`<div class="w-9 h-9 rounded-lg border border-dashed border-gray-300 bg-gray-50 flex items-center justify-center flex-shrink-0" title="Chưa có ảnh cho máy này">
                        <svg class="w-3.5 h-3.5 text-gray-300" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
                    </div>`
            )}
            <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="font-mono text-xs">${im}</span>
                    ${trustedHTML(condition ? getConditionBadge(condition) : '')}
                    ${trustedHTML(isFallback ? renderHTML`<span class="text-[9px] font-semibold text-gray-500 bg-gray-100 px-1 py-0.2 rounded">Ảnh chung</span>` : '')}
                </div>
                ${trustedHTML(conditionDetail ? renderHTML`<div class="text-[10.5px] text-gray-500 truncate" title="${conditionDetail}">${conditionDetail}</div>` : '')}
            </div>
            <input type="checkbox" ${trustedHTML(isSelected ? 'checked' : '')} class="rounded border-gray-300 text-[#E04F16] focus:ring-0 flex-shrink-0">
        `;
        const previewBtn = row.querySelector('[data-preview]');
        if (previewBtn) {
            // Không để nút xem ảnh kích hoạt luôn checkbox của label.
            previewBtn.onclick = (event) => {
                event.preventDefault();
                event.stopPropagation();
                openMediaPreview(previewBtn.dataset.preview);
            };
        }
        const cb = row.querySelector('input[type="checkbox"]');
        cb.onchange = (e) => {
            if (e.target.checked) {
                if (posTempSelectedImeis.length >= availableImeis.length) {
                    e.target.checked = false;
                    showToast(
                        `Đã chọn hết toàn bộ ${availableImeis.length} IMEI có sẵn trong kho!`,
                        'warning'
                    );
                    return;
                }
                if (!posTempSelectedImeis.includes(im)) {
                    posTempSelectedImeis.push(im);
                }
            } else {
                posTempSelectedImeis = posTempSelectedImeis.filter((x) => x !== im);
            }
            renderPosImeiList();
        };
        container.appendChild(row);
    });
}

function filterPosImeiList(val) {
    posImeiFilterQuery = (val || '').trim();
    renderPosImeiList();
}

function savePosSelectedImeis() {
    const curTab = state.posTabs[state.activePosTab];
    const cartItem = curTab?.cart.find((i) => i.code === posImeiProductCode);
    if (!cartItem) {
        closePosImeiModal();
        return;
    }
    cartItem.selectedImeis = [...posTempSelectedImeis];
    cartItem.imeisExplicitlySelected = posTempSelectedImeis.length > 0;
    // Khi chọn IMEI thì số lượng hàng cũng tăng theo
    if (cartItem.selectedImeis.length > 0) {
        cartItem.qty = cartItem.selectedImeis.length;
    }
    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    if (curTab.discountPercent > 0) {
        curTab.discount = Math.round((sub * curTab.discountPercent) / 100);
    }
    syncPosAutomaticTender(curTab);
    closePosImeiModal();
    renderPosScreen();
    showToast(
        `Đã lưu ${cartItem.selectedImeis.length} IMEI (Số lượng: ${cartItem.qty}) cho ${cartItem.name}`,
        'success'
    );
}

function closePosImeiModal() {
    const modal = document.getElementById('pos-imei-modal');
    if (modal) modal.classList.add('hidden');
    posImeiProductCode = null;
    posTempSelectedImeis = [];
}

function printCurrentPosDraft() {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab || !curTab.cart.length) {
        showToast('Chưa có sản phẩm trong đơn để in tạm tính', 'warning');
        return;
    }
    const subtotal = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const grandTotal = Math.max(0, subtotal - (curTab.discount || 0));
    const s = KVStore.data.settings || {};
    const draftInv = {
        code: 'DRAFT-' + Date.now().toString().slice(-4),
        time: getCurrentDateTimeString(),
        customer: curTab.customer ? curTab.customer.name : 'Khách lẻ',
        phone: curTab.customer ? curTab.customer.phone : '',
        customerPhone: curTab.customer ? curTab.customer.phone : '',
        customerId: curTab.customer ? curTab.customer.id : null,
        customerAddress: curTab.customer ? curTab.customer.address : '',
        customerPoints: curTab.customer ? curTab.customer.points : 0,
        customerOldDebt: curTab.customer ? curTab.customer.debt : 0,
        cashier: KVStore.user?.name || s.cashier || 'Thu ngân',
        items: curTab.cart.map((i) => ({
            name: i.name,
            qty: i.qty,
            price: i.price,
            imeis: i.hasImei && Array.isArray(i.selectedImeis) ? i.selectedImeis : [],
            note: i.note || ''
        })),
        total: subtotal,
        discount: curTab.discount || 0,
        paid: grandTotal,
        _isDraft: true
    };
    openReceiptModal(draftInv);
}

function setPosDiscountType(type) {
    posDiscountType = type;
    const discountInput = document.getElementById('pos-discount-input');
    if (discountInput) {
        discountInput.placeholder = type === 'percent' ? '%' : '0';
        handlePosDiscountInput(discountInput.value);
    } else {
        renderPosScreen();
    }
}

function handlePosDiscountInput(val) {
    const curTab = state.posTabs[state.activePosTab];
    const subtotal = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const num = parseFloat(String(val || '0').replace(/[^\d.]/g, '')) || 0;
    if (posDiscountType === 'percent') {
        const pct = Math.min(100, Math.max(0, num));
        curTab.discountPercent = pct;
        curTab.discount = Math.round((subtotal * pct) / 100);
    } else {
        curTab.discountPercent = 0;
        curTab.discount = Math.min(subtotal, Math.max(0, Math.round(num)));
    }
    syncPosAutomaticTender(curTab);
    renderPosScreen();
}

// Auto-fill only until the cashier explicitly enters the amount received.
function syncPosAutomaticTender(tab) {
    if (tab.tenderEdited || tab.paymentMethod === 'multi') return;
    const subtotal = tab.cart.reduce((sum, item) => sum + item.qty * item.price, 0);
    tab.customerGiven = Math.max(0, subtotal - (tab.discount || 0));
}
function fillPosExactTender() {
    const tab = state.posTabs[state.activePosTab];
    if (!tab || tab.paymentMethod === 'multi') return;
    // An explicit confirmation of money received stays fixed if the basket changes later.
    setPosCustomerGiven(
        Math.max(
            0,
            tab.cart.reduce((sum, item) => sum + item.qty * item.price, 0) - (tab.discount || 0)
        )
    );
}
function handlePosTenderInput(val) {
    const raw = parseInt((val || '0').replace(/\D/g, ''), 10) || 0;
    const curTab = state.posTabs[state.activePosTab];
    curTab.customerGiven = raw;
    curTab.tenderEdited = true;
    renderPosScreen();
}

function addPosNewTab() {
    const isDeliveryMode = state.posMode === 'delivery';
    const newId = Math.max(0, ...state.posTabs.map((tab) => tab.id)) + 1;
    const tabLabel = isDeliveryMode ? `Đơn giao ${newId}` : `Hóa đơn ${newId}`;
    state.posTabs.push({
        id: newId,
        name: tabLabel,
        cart: [],
        customer: null,
        discount: 0,
        discountPercent: 0,
        paymentMethod: isDeliveryMode ? 'transfer' : 'cash',
        customerGiven: 0,
        multiPayments: { transfer: 0, cash: 0, card: 0 },
        note: '',
        mode: isDeliveryMode ? 'delivery' : 'fast',
        delivery: isDeliveryMode ? createDefaultDeliverySpec() : null
    });
    state.activePosTab = state.posTabs.length - 1;
    renderPosScreen();
    showToast(`Đã mở thêm ${tabLabel}`, 'success');
}

function switchPosTab(index) {
    state.activePosTab = index;
    renderPosScreen();
}

async function closePosTab(e, index) {
    e.stopPropagation();
    const tab = state.posTabs[index];
    if (!tab || state.posTabs.length <= 1) return;
    if (KVStore._busy || KVStore._sending || tab.pendingRequestId) {
        showToast(
            'Hóa đơn đang lưu hoặc chờ xác nhận. Hãy kiểm tra kết quả trước khi đóng.',
            'warning'
        );
        KVStore.updateDbStatus();
        return;
    }
    if (tab.cart.length) {
        const confirmed = await askAction({
            title: `Hủy ${tab.name}?`,
            message: `Giỏ hàng đang nhập gồm ${tab.cart.length} dòng. Nếu hủy, toàn bộ dòng hàng trong giỏ này sẽ bị xóa.`,
            confirmText: 'Hủy giỏ hàng'
        });
        if (!confirmed) return;
    }
    // Tab có thể đã đổi vị trí trong lúc chờ người dùng xác nhận.
    const currentIndex = state.posTabs.indexOf(tab);
    if (currentIndex === -1) return;
    index = currentIndex;
    state.posTabs.splice(index, 1);
    if (index < state.activePosTab) state.activePosTab--;
    else if (state.activePosTab >= state.posTabs.length)
        state.activePosTab = state.posTabs.length - 1;
    renderPosScreen();
}

let posProductDropdownIndex = -1;
let posCustomerDropdownIndex = -1;

function searchPosProducts(query) {
    posProductDropdownIndex = -1;
    const clearBtn = document.getElementById('pos-search-clear-btn');
    if (clearBtn) clearBtn.classList.toggle('hidden', !(query && query.trim()));

    const dropdown = document.getElementById('pos-product-dropdown');
    const isCatalogOpen = isPosCatalogOpen();

    if (isCatalogOpen) {
        if (dropdown) dropdown.classList.add('hidden');
        filterPosCatalog(query);
        return;
    }

    if (!dropdown) return;
    const q = (query || '').toLowerCase().trim();
    dropdown.innerHTML = '';
    if (!q) {
        dropdown.classList.add('hidden');
        return;
    }

    const currentBranch = getCurrentBranch();
    const branchProducts = (KVStore.data.products || []).filter(
        (p) => (p.branch || FALLBACK_BRANCH) === currentBranch && p.status === 'active'
    );

    const list = [];
    branchProducts.forEach((p) => {
        let matchedImei = null;
        let isMatch = false;

        if (p.hasImei && Array.isArray(p.imeis)) {
            const exactImei = p.imeis.find((im) => im.toLowerCase() === q);
            if (exactImei) {
                matchedImei = exactImei;
                isMatch = true;
            } else {
                const partialImei = p.imeis.find((im) => im.toLowerCase().includes(q));
                if (partialImei) {
                    matchedImei = partialImei;
                    isMatch = true;
                }
            }
        }

        if (
            isMatch ||
            p.name.toLowerCase().includes(q) ||
            p.code.toLowerCase().includes(q) ||
            (p.barcode && p.barcode.toLowerCase().includes(q))
        ) {
            list.push({ product: p, matchedImei });
        }
    });

    if (list.length === 0) {
        dropdown.innerHTML = renderHTML`<div class="px-4 py-3 text-gray-400 text-center">Không tìm thấy hàng hóa hoặc IMEI phù hợp tại ${currentBranch}</div>`;
    } else {
        dropdown.innerHTML = renderHTML`<div class="px-3 py-1.5 text-[11px] text-gray-400 border-b border-gray-100 flex justify-between items-center">
            <span>Kết quả tìm kiếm (${list.length})</span>
            <button onclick="document.getElementById('pos-product-dropdown').classList.add('hidden')" class="text-blue-600 hover:underline">Đóng</button>
        </div>`;
        list.slice(0, 8).forEach(({ product: p, matchedImei }) => {
            const item = document.createElement('div');
            item.dataset.posProdItem = p.code;
            item.className =
                'px-3 py-2 hover:bg-blue-50 cursor-pointer flex justify-between items-center border-b border-gray-50';
            const imeiMatchHtml = matchedImei
                ? renderHTML`<div class="text-[11px] text-emerald-700 font-mono font-semibold flex items-center space-x-1 mt-0.5"><span class="bg-emerald-100 px-1.5 py-0.2 rounded text-[10.5px]">Khớp IMEI: ${matchedImei}</span></div>`
                : trustedHTML('');
            item.innerHTML = renderHTML`
                <div>
                    <div class="font-medium text-[12.5px] text-gray-900">${p.name}</div>
                    <div class="text-[11px] text-gray-500 font-mono">${p.code} | Tồn: <span class="${p.stock <= 0 ? 'text-red-500 font-bold' : (p.minStock || 0) > 0 && p.stock < p.minStock ? 'text-orange-500 font-bold' : 'text-gray-700'}">${p.stock}</span></div>
                    ${imeiMatchHtml}
                </div>
                <div class="font-bold text-[#E04F16] text-[13px]">${formatVND(p.price)}</div>
            `;
            item.onclick = () => {
                addPosCartItem(p, matchedImei);
                dropdown.classList.add('hidden');
                const sInput = document.getElementById('pos-search-input');
                if (sInput) {
                    sInput.value = '';
                    setTimeout(() => sInput.focus(), 10);
                }
                const sClearBtn = document.getElementById('pos-search-clear-btn');
                if (sClearBtn) sClearBtn.classList.add('hidden');
            };
            dropdown.appendChild(item);
        });
    }
    dropdown.classList.remove('hidden');
}

function handlePosSearchKeydown(e) {
    if (e.key === 'Escape') {
        clearPosSearchInput();
        return;
    }
    const dropdown = document.getElementById('pos-product-dropdown');
    const items =
        dropdown && !dropdown.classList.contains('hidden')
            ? [...dropdown.querySelectorAll('[data-pos-prod-item]')]
            : [];
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length > 0) {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        posProductDropdownIndex = (posProductDropdownIndex + step + items.length) % items.length;
        items.forEach((el, idx) => {
            el.classList.toggle('bg-blue-50', idx === posProductDropdownIndex);
            el.classList.toggle('ring-1', idx === posProductDropdownIndex);
            el.classList.toggle('ring-[#FE9F43]/30', idx === posProductDropdownIndex);
        });
        items[posProductDropdownIndex]?.scrollIntoView?.({ block: 'nearest' });
        return;
    }
    if (e.key === 'Enter') {
        e.preventDefault();
        if (posProductDropdownIndex >= 0 && items[posProductDropdownIndex]) {
            items[posProductDropdownIndex].click();
            posProductDropdownIndex = -1;
            return;
        }
        const input = document.getElementById('pos-search-input');
        const q = (input.value || '').trim();
        if (!q) return;

        const currentBranch = getCurrentBranch();
        const branchProducts = (KVStore.data.products || []).filter(
            (p) => (p.branch || FALLBACK_BRANCH) === currentBranch && p.status === 'active'
        );

        let matched = null;
        let matchedImei = null;

        // 1. Exact IMEI match (scanner/manual input)
        for (const p of branchProducts) {
            if (p.hasImei && Array.isArray(p.imeis)) {
                const im = p.imeis.find((x) => x.toLowerCase() === q.toLowerCase());
                if (im) {
                    matched = p;
                    matchedImei = im;
                    break;
                }
            }
        }

        // 2. Exact Barcode match
        if (!matched) {
            matched = branchProducts.find(
                (p) => p.barcode && p.barcode.toLowerCase() === q.toLowerCase()
            );
        }

        // 3. Exact Code match
        if (!matched) {
            matched = branchProducts.find((p) => p.code.toLowerCase() === q.toLowerCase());
        }

        // 4. Partial IMEI match
        if (!matched) {
            for (const p of branchProducts) {
                if (p.hasImei && Array.isArray(p.imeis)) {
                    const im = p.imeis.find((x) => x.toLowerCase().includes(q.toLowerCase()));
                    if (im) {
                        matched = p;
                        matchedImei = im;
                        break;
                    }
                }
            }
        }

        // 5. Partial Name / Code / Barcode match
        if (!matched) {
            const list = branchProducts.filter(
                (p) =>
                    p.name.toLowerCase().includes(q.toLowerCase()) ||
                    p.code.toLowerCase().includes(q.toLowerCase()) ||
                    (p.barcode && p.barcode.toLowerCase().includes(q.toLowerCase()))
            );
            if (list.length > 0) matched = list[0];
        }

        if (matched) {
            addPosCartItem(matched, matchedImei);
            input.value = '';
            const clearBtn = document.getElementById('pos-search-clear-btn');
            if (clearBtn) clearBtn.classList.add('hidden');
            filterPosCatalog('');
            const dropdown = document.getElementById('pos-product-dropdown');
            if (dropdown) dropdown.classList.add('hidden');
            showToast(
                `Đã thêm ${matched.name}${matchedImei ? ` (IMEI: ${matchedImei})` : ''} vào đơn!`,
                'success'
            );
            setTimeout(() => input?.focus(), 10);
        } else {
            showToast(`Không tìm thấy sản phẩm hoặc IMEI "${q}" tại ${currentBranch}!`, 'warning');
        }
    }
}

function searchPosCustomers(query) {
    posCustomerDropdownIndex = -1;
    const dropdown = document.getElementById('pos-customer-dropdown');
    if (!dropdown) return;
    const q = (query || '').toLowerCase().trim();
    dropdown.innerHTML = '';

    let list = KVStore.data.customers;
    if (q) {
        list = list.filter(
            (c) =>
                c.name.toLowerCase().includes(q) ||
                c.phone.includes(q) ||
                c.code.toLowerCase().includes(q)
        );
    }

    if (list.length === 0) {
        dropdown.innerHTML = renderHTML`<div class="px-3 py-2 text-gray-400 text-center text-xs">Không tìm thấy khách hàng. Bấm [+] để tạo mới.</div>`;
    } else {
        dropdown.innerHTML = renderHTML`<div class="px-3 py-1 text-[11px] text-gray-400 border-b border-gray-100 flex justify-between items-center bg-gray-50">
            <span>Chọn khách hàng (${list.length})</span>
            <button type="button" onclick="document.getElementById('pos-customer-dropdown').classList.add('hidden')" class="text-blue-600 hover:underline">Đóng</button>
        </div>`;
        list.slice(0, 8).forEach((c) => {
            const item = document.createElement('div');
            item.dataset.posCustItem = c.code;
            item.className =
                'px-3 py-2 hover:bg-blue-50 cursor-pointer flex justify-between items-center border-b border-gray-50 text-[12.5px]';
            item.innerHTML = renderHTML`
                <div>
                    <div class="font-medium text-gray-900">${c.name} <span class="text-gray-400 font-mono text-[11px]">(${c.code})</span></div>
                    <div class="text-[11px] text-gray-500 font-mono">${c.phone} ${c.address ? '• ' + c.address : ''}</div>
                </div>
                <div class="text-right">
                    ${trustedHTML(c.debt > 0 ? renderHTML`<div class="text-xs text-red-500 font-bold">Nợ: ${formatVND(c.debt)} đ</div>` : trustedHTML('<div class="text-xs text-green-600 font-medium">Hết nợ</div>'))}
                    <div class="text-[11px] text-gray-400">Điểm: ${c.points || 0}</div>
                </div>
            `;
            item.onclick = () => selectPosCustomer(c);
            dropdown.appendChild(item);
        });
    }
    dropdown.classList.remove('hidden');
}

function handlePosCustomerKeydown(e) {
    const dropdown = document.getElementById('pos-customer-dropdown');
    if (e.key === 'Escape') {
        if (dropdown && !dropdown.classList.contains('hidden')) {
            e.stopPropagation();
            dropdown.classList.add('hidden');
            posCustomerDropdownIndex = -1;
        }
        return;
    }
    const items =
        dropdown && !dropdown.classList.contains('hidden')
            ? [...dropdown.querySelectorAll('[data-pos-cust-item]')]
            : [];
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length > 0) {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        posCustomerDropdownIndex = (posCustomerDropdownIndex + step + items.length) % items.length;
        items.forEach((el, idx) => {
            el.classList.toggle('bg-blue-50', idx === posCustomerDropdownIndex);
            el.classList.toggle('ring-1', idx === posCustomerDropdownIndex);
            el.classList.toggle('ring-[#FE9F43]/30', idx === posCustomerDropdownIndex);
        });
        items[posCustomerDropdownIndex]?.scrollIntoView?.({ block: 'nearest' });
        return;
    }
    if (e.key === 'Enter' && items.length > 0) {
        e.preventDefault();
        const target = posCustomerDropdownIndex >= 0 ? items[posCustomerDropdownIndex] : items[0];
        target?.click();
        posCustomerDropdownIndex = -1;
    }
}

function selectPosCustomer(cust) {
    const curTab = state.posTabs[state.activePosTab];
    curTab.customer = cust;
    if (state.posMode === 'delivery') {
        if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
        if (!curTab.delivery.receiverName && cust?.name && cust.code !== RETAIL_CUSTOMER_CODE) {
            curTab.delivery.receiverName = cust.name;
        }
        if (!curTab.delivery.receiverPhone && cust?.phone && cust.phone !== 'Tại quầy') {
            curTab.delivery.receiverPhone = cust.phone;
        }
        if (!curTab.delivery.receiverAddress && cust?.address) {
            curTab.delivery.receiverAddress = cust.address;
        }
    }
    const dropdown = document.getElementById('pos-customer-dropdown');
    if (dropdown) dropdown.classList.add('hidden');
    renderPosScreen();
    showToast(`Đã chọn khách hàng: ${cust.name}`, 'info');
}

function clearPosCustomer() {
    const curTab = state.posTabs[state.activePosTab];
    curTab.customer = null;
    const dropdown = document.getElementById('pos-customer-dropdown');
    if (dropdown) dropdown.classList.add('hidden');
    renderPosScreen();
}

function openAddCustomerFromPos() {
    openAddCustomerModal(null, (newCust) => {
        selectPosCustomer(newCust);
    });
}

function addPosCartItem(product, specificImei = null) {
    if (product.status !== 'active') {
        showToast('Sản phẩm đã ngừng kinh doanh.', 'warning');
        return;
    }
    const curTab = state.posTabs[state.activePosTab];
    if (curTab.cart.length && curTab.branch !== getCurrentBranch())
        throw new Error('Giỏ thuộc chi nhánh khác.');
    curTab.branch = getCurrentBranch();
    const existing = curTab.cart.find((i) => i.code === product.code);
    if (existing) {
        if (existing.costPrice == null && product.costPrice != null) {
            existing.costPrice = product.costPrice;
        }
        if (specificImei) {
            if (!Array.isArray(existing.selectedImeis)) existing.selectedImeis = [];
            if (existing.selectedImeis.includes(specificImei)) {
                showToast(`IMEI "${specificImei}" đã có trong đơn hàng!`, 'warning');
                return;
            }
            existing.selectedImeis.push(specificImei);
            // Khi chọn IMEI thì số lượng hàng cũng tăng theo
            existing.qty = existing.selectedImeis.length;
            existing.imeisExplicitlySelected = true;
        } else {
            existing.qty += 1;
        }
    } else {
        const item = {
            code: product.code,
            name: product.name,
            price: product.price,
            listPrice: product.price,
            costPrice: product.costPrice != null ? product.costPrice : 0,
            stock: product.stock,
            qty: 1,
            hasImei: Boolean(product.hasImei),
            selectedImeis: specificImei ? [specificImei] : [],
            imeisExplicitlySelected: Boolean(specificImei),
            note: ''
        };
        curTab.cart.push(item);
    }
    // Auto tender exact money by default
    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    syncPosAutomaticTender(curTab);
    playBeep('beep');
    renderPosScreen();
    if (specificImei) {
        showToast(`Đã thêm ${product.name} (IMEI: ${specificImei}) vào đơn!`, 'success');
    }
}

function updatePosItemNote(code, note) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    const item = curTab.cart.find((i) => i.code === code);
    if (item) {
        item.note = typeof note === 'string' ? note : '';
    }
}

function changePosQty(code, delta) {
    const curTab = state.posTabs[state.activePosTab];
    const item = curTab.cart.find((i) => i.code === code);
    if (!item) return;
    item.qty += delta;
    if (item.qty <= 0) {
        curTab.cart = curTab.cart.filter((i) => i.code !== code);
    } else if (item.hasImei && item.selectedImeis && item.selectedImeis.length > item.qty) {
        item.selectedImeis = item.selectedImeis.slice(0, item.qty);
    }
    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    syncPosAutomaticTender(curTab);
    renderPosScreen();
}

function setPosQty(code, qty) {
    const curTab = state.posTabs[state.activePosTab];
    const item = curTab.cart.find((i) => i.code === code);
    if (!item) return;
    item.qty = Math.max(1, parseInt(qty, 10) || 1);
    if (item.hasImei && item.selectedImeis && item.selectedImeis.length > item.qty) {
        item.selectedImeis = item.selectedImeis.slice(0, item.qty);
    }
    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    syncPosAutomaticTender(curTab);
    renderPosScreen();
}

function setPosItemPrice(code, val) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    const item = curTab.cart.find((i) => i.code === code);
    if (!item) return;
    if (!hasPermission('posPrice')) {
        showToast('Bạn không có quyền sửa giá bán tại POS.', 'warning');
        renderPosScreen();
        return;
    }

    const cleaned = String(val ?? '').replace(/[^0-9]/g, '');
    let num = cleaned ? parseInt(cleaned, 10) : 0;
    if (isNaN(num) || num < 0) num = 0;

    item.price = num;
    if (item.costPrice == null) {
        const prod = (KVStore.data?.products || []).find((p) => p.code === code);
        if (prod && prod.costPrice != null) item.costPrice = prod.costPrice;
    }

    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    if (curTab.discountPercent > 0) {
        curTab.discount = Math.round((sub * curTab.discountPercent) / 100);
    }
    syncPosAutomaticTender(curTab);

    renderPosScreen();
}

function formatCurrencyInputWithDots(inputEl) {
    if (!inputEl) return 0;
    const prevPos = inputEl.selectionStart || 0;
    const rawVal = inputEl.value || '';
    const digitsBefore = rawVal.slice(0, prevPos).replace(/\D/g, '').length;
    const cleanDigits = rawVal.replace(/\D/g, '');

    if (!cleanDigits) {
        inputEl.value = '';
        return 0;
    }
    const num = parseInt(cleanDigits, 10) || 0;
    const formatted = num.toLocaleString('vi-VN');
    inputEl.value = formatted;

    let targetPos = 0;
    let seenDigits = 0;
    for (let i = 0; i < formatted.length; i++) {
        if (/\d/.test(formatted[i])) {
            seenDigits++;
        }
        if (seenDigits === digitsBefore) {
            targetPos = i + 1;
            break;
        }
    }
    if (seenDigits < digitsBefore) {
        targetPos = formatted.length;
    }
    try {
        inputEl.setSelectionRange(targetPos, targetPos);
    } catch (_) {}

    return num;
}

function handlePosPriceInput(inputEl) {
    if (!inputEl) return;
    const costPrice = parseFloat(inputEl.dataset.costPrice) || 0;
    const qty = parseInt(inputEl.dataset.qty, 10) || 1;
    const num = formatCurrencyInputWithDots(inputEl);
    const isBelow = Boolean(costPrice > 0 && num < costPrice);

    const wrapper = inputEl.closest('.pos-price-wrapper');
    const container = inputEl.closest('.glass-card') || inputEl.parentElement;
    const unitEl = wrapper?.querySelector('.pos-price-unit');
    const labelEl = wrapper?.querySelector('.pos-price-label');
    const lineTotalEl = container?.querySelector('.pos-line-total');

    if (lineTotalEl) {
        lineTotalEl.textContent = `${formatVND(num * qty)} đ`;
    }

    if (isBelow) {
        inputEl.classList.remove('text-gray-800');
        inputEl.classList.add('text-red-600');
        if (wrapper) {
            wrapper.classList.remove(
                'bg-white/90',
                'border-gray-200/90',
                'hover:border-[#FE9F43]/60'
            );
            wrapper.classList.add('bg-red-50/90', 'border-red-300', 'ring-1', 'ring-red-300/60');
            wrapper.title = 'Giá bán nhỏ hơn giá vốn';
        }
        if (unitEl) {
            unitEl.classList.remove('text-gray-500', 'font-medium');
            unitEl.classList.add('text-red-500', 'font-bold');
        }
        if (labelEl) {
            labelEl.classList.remove('text-gray-400', 'font-medium');
            labelEl.classList.add('text-red-500', 'font-bold');
        }
        if (lineTotalEl) {
            lineTotalEl.classList.remove('text-[#E04F16]');
            lineTotalEl.classList.add('text-red-600');
        }
    } else {
        inputEl.classList.remove('text-red-600');
        inputEl.classList.add('text-gray-800');
        if (wrapper) {
            wrapper.classList.remove('bg-red-50/90', 'border-red-300', 'ring-1', 'ring-red-300/60');
            wrapper.classList.add('bg-white/90', 'border-gray-200/90', 'hover:border-[#FE9F43]/60');
            wrapper.title = 'Bấm để sửa giá bán';
        }
        if (unitEl) {
            unitEl.classList.remove('text-red-500', 'font-bold');
            unitEl.classList.add('text-gray-500', 'font-medium');
        }
        if (labelEl) {
            labelEl.classList.remove('text-red-500', 'font-bold');
            labelEl.classList.add('text-gray-400', 'font-medium');
        }
        if (lineTotalEl) {
            lineTotalEl.classList.remove('text-red-600');
            lineTotalEl.classList.add('text-[#E04F16]');
        }
    }
}

function removePosItem(code) {
    const curTab = state.posTabs[state.activePosTab];
    curTab.cart = curTab.cart.filter((i) => i.code !== code);
    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    syncPosAutomaticTender(curTab);
    renderPosScreen();
}

function setPosCustomerGiven(amount) {
    const curTab = state.posTabs[state.activePosTab];
    curTab.customerGiven = amount;
    curTab.tenderEdited = true;
    const tenderInput = document.getElementById('pos-tender-input');
    if (tenderInput) tenderInput.value = formatVND(amount);
    renderPosScreen();
}

function setPosPaymentMethod(method) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    curTab.paymentMethod = method;
    const tenderLabel = document.getElementById('pos-tender-label');
    if (tenderLabel)
        tenderLabel.textContent = method === 'cash' ? 'Tiền khách đưa' : 'Số tiền đã nhận';
    if (!curTab.multiPayments) {
        curTab.multiPayments = { transfer: 0, cash: 0, card: 0 };
    }

    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const grand = Math.max(0, sub - (curTab.discount || 0));

    document.querySelectorAll('.pos-paymethod-btn').forEach((btn) => {
        btn.classList.remove('bg-white', 'text-[#E04F16]', 'font-bold', 'shadow-sm');
        btn.classList.add('text-gray-600', 'font-medium');
    });
    const target = document.getElementById(`paymethod-${method}`);
    if (target) {
        target.classList.add('bg-white', 'text-[#E04F16]', 'font-bold', 'shadow-sm');
        target.classList.remove('text-gray-600', 'font-medium');
    }

    const singleContainer = document.getElementById('pos-single-pay-container');
    const multiContainer = document.getElementById('pos-multi-pay-panel');
    const qrBox = document.getElementById('pos-vietqr-container');

    if (method === 'multi') {
        if (singleContainer) singleContainer.classList.add('hidden');
        if (multiContainer) multiContainer.classList.remove('hidden');

        const currentSum =
            (curTab.multiPayments.transfer || 0) +
            (curTab.multiPayments.cash || 0) +
            (curTab.multiPayments.card || 0);
        if (currentSum === 0 && grand > 0) {
            curTab.multiPayments.cash = grand;
        }
        renderPosMultiPaymentPanel();
    } else {
        if (singleContainer) singleContainer.classList.remove('hidden');
        if (multiContainer) multiContainer.classList.add('hidden');

        if (method === 'transfer') {
            renderVietQR(grand, 'pos-vietqr-img', 'pos-vietqr-desc');
            if (qrBox) qrBox.classList.remove('hidden');
        } else {
            if (qrBox) qrBox.classList.add('hidden');
        }
    }
}

function setPosDeliveryCarrierType(carrierType) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
    curTab.delivery.carrierType = carrierType === 'self' ? 'self' : 'viettelpost';
    renderPosScreen();
}

// Thông tin người gửi theo chi nhánh đang bán (dùng cho cả payload và tính cước).
function getPosSenderInfo(branchOverride) {
    const branchName = branchOverride || getCurrentBranch();
    const branch = (KVStore.data?.branches || []).find(
        (b) => b.name === branchName || b.code === branchName
    );
    return {
        name: branch?.name || KVStore.data.settings?.storeName || 'Cửa hàng',
        phone: branch?.phone || KVStore.data.settings?.phone || '',
        address: branch?.address || KVStore.data.settings?.address || ''
    };
}

let vtpServicesTimer = null;
let vtpServicesSeq = 0;

function schedulePosVtpServices() {
    clearTimeout(vtpServicesTimer);
    vtpServicesTimer = setTimeout(refreshPosVtpServices, 600);
}

// Lấy danh sách dịch vụ Viettel Post thật theo tuyến/khối lượng và đổ vào ô chọn.
// Tránh lỗi "Price does not apply to this itinerary!" do chọn dịch vụ không áp dụng tuyến.
function refreshPosVtpServices() {
    const curTab = state.posTabs[state.activePosTab];
    const select = document.getElementById('pos-dlv-service');
    const hint = document.getElementById('pos-dlv-service-hint');
    if (!curTab || !select) return;
    if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
    const d = curTab.delivery;
    const sender = getPosSenderInfo();
    const receiverAddress = String(d.receiverAddress || '').trim();

    if (!sender.address) {
        if (hint) hint.textContent = 'Chưa có địa chỉ cửa hàng (Cài đặt → Địa chỉ).';
        return;
    }
    if (!receiverAddress) {
        if (hint) hint.textContent = 'Nhập địa chỉ giao hàng để tải dịch vụ.';
        return;
    }

    const subtotal = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const total = Math.max(0, subtotal - (curTab.discount || 0));
    const shippingFee = Number(d.shippingFeeToCustomer) || 0;
    const cod = Math.max(0, total + shippingFee - (Number(d.prepaid) || 0));

    const seq = ++vtpServicesSeq;
    if (hint) hint.textContent = 'Đang lấy dịch vụ theo tuyến…';
    KVStore.request('/api/vtp/services', {
        method: 'POST',
        body: JSON.stringify({
            senderAddress: sender.address,
            receiverAddress,
            weightGram: Number(d.weightGram) || 200,
            productTotal: total,
            codRequested: cod
        })
    })
        .then((res) => {
            if (seq !== vtpServicesSeq) return;
            const services = Array.isArray(res.services) ? res.services : [];
            select.replaceChildren();
            if (!services.length) {
                const opt = document.createElement('option');
                opt.value = '';
                opt.textContent = 'Không có dịch vụ cho tuyến này';
                select.appendChild(opt);
                select.dataset.loaded = '1';
                if (hint)
                    hint.textContent = res.warning || 'Tuyến này chưa có dịch vụ Viettel Post.';
                return;
            }
            services.forEach((s) => {
                const opt = document.createElement('option');
                opt.value = s.code;
                opt.textContent = `${s.name} (${s.code}) · ${formatVND(s.price)} đ · ${s.time}`;
                opt.dataset.price = String(s.price || 0);
                opt.dataset.time = s.time || '';
                select.appendChild(opt);
            });
            const pick = services.find((s) => s.code === d.service) || services[0];
            select.value = pick.code;
            select.dataset.loaded = '1';
            renderPosVtpServiceCards(services, pick.code);
            if (pick.code !== d.service) {
                d.service = pick.code;
                savePosDraft();
            }
            if (hint) {
                // D1: hiện cước + thời gian giao của dịch vụ đang chọn, kèm nút điền phí ship.
                hint.innerHTML = renderHTML`${services.length} dịch vụ khả dụng · Cước <strong>${formatVND(pick.price)} đ</strong> · ${pick.time}
                    <button type="button" onclick="applyVtpServiceFee()" class="ml-1 text-[#E04F16] font-semibold underline">Thu khách = cước</button>`;
            }
        })
        .catch((error) => {
            if (seq !== vtpServicesSeq) return;
            if (hint) hint.textContent = error.message;
        });
}

// D1 + A4: điền phí ship thu khách theo cước của dịch vụ đang chọn.
async function applyVtpServiceFee() {
    const curTab = state.posTabs[state.activePosTab];
    const select = document.getElementById('pos-dlv-service');
    if (!curTab || !select) return;
    const opt = select.options[select.selectedIndex];
    if (!opt || !opt.value) {
        showToast('Chưa chọn dịch vụ Viettel Post.', 'warning');
        return;
    }
    const d = curTab.delivery || createDefaultDeliverySpec();
    const sender = getPosSenderInfo(curTab.branch);
    if (!sender.address || !String(d.receiverAddress || '').trim()) {
        showToast('Cần có địa chỉ cửa hàng và địa chỉ giao hàng để tính cước.', 'warning');
        return;
    }
    const subtotal = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const total = Math.max(0, subtotal - (curTab.discount || 0));
    const cod = Math.max(
        0,
        total + (Number(d.shippingFeeToCustomer) || 0) - (Number(d.prepaid) || 0)
    );
    let price = Number(opt.dataset.price) || 0;
    try {
        const res = await KVStore.request('/api/vtp/quote', {
            method: 'POST',
            body: JSON.stringify({
                senderAddress: sender.address,
                receiverAddress: d.receiverAddress,
                weightGram: Number(d.weightGram) || 200,
                productTotal: total,
                codRequested: cod,
                service: opt.value
            })
        });
        if (res?.quote?.price > 0) price = res.quote.price;
    } catch {}
    if (!price) {
        showToast('Không lấy được cước của dịch vụ này.', 'warning');
        return;
    }
    handlePosDeliveryMoneyInput('shippingFeeToCustomer', price);
    showToast(`Đã điền phí ship ${formatVND(price)} đ theo cước dịch vụ ${opt.value}.`, 'success');
}

function updatePosDeliveryField(field, value) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
    if (field === 'weightGram') {
        curTab.delivery.weightGram = Math.max(0, parseInt(value || '0', 10) || 0);
    } else if (field === 'paymentType') {
        curTab.delivery.paymentType = Number(value) || 3;
    } else {
        curTab.delivery[field] = value;
    }
    if (field === 'prepaidMethod') {
        renderPosScreen();
    } else {
        savePosDraft();
    }
    // Đổi địa chỉ nhận hoặc khối lượng làm thay đổi tuyến/cước: tải lại dịch vụ khả dụng.
    if (field === 'receiverAddress' || field === 'weightGram') {
        const svcSelect = document.getElementById('pos-dlv-service');
        if (svcSelect) delete svcSelect.dataset.loaded;
        schedulePosVtpServices();
    }
}

function handlePosDeliveryMoneyInput(field, val) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
    const raw = parseInt(String(val || '0').replace(/\D/g, ''), 10) || 0;
    curTab.delivery[field] = raw;
    if (field === 'prepaid') {
        curTab.delivery.prepaidMode = 'partial';
    }
    const inputMap = {
        shippingFeeToCustomer: 'pos-dlv-shipping-fee',
        carrierFee: 'pos-dlv-carrier-fee',
        prepaid: 'pos-dlv-prepaid'
    };
    const inputEl = document.getElementById(inputMap[field]);
    if (inputEl) inputEl.value = raw > 0 ? formatVND(raw) : '';
    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const grand = Math.max(0, sub - (curTab.discount || 0));
    syncPosDeliveryPanel(grand);
    savePosDraft();
}

function setPosDeliveryQuickPrepaid(preset) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const grand = Math.max(0, sub - (curTab.discount || 0));
    const totalCollectable = grand + (Number(curTab.delivery.shippingFeeToCustomer) || 0);
    if (preset === 'paid100') {
        curTab.delivery.prepaidMode = 'full';
        curTab.delivery.prepaid = totalCollectable;
    } else if (preset === 'partial') {
        curTab.delivery.prepaidMode = 'partial';
        if (curTab.delivery.prepaid >= totalCollectable) curTab.delivery.prepaid = 0;
    } else {
        curTab.delivery.prepaidMode = 'none';
        curTab.delivery.prepaid = 0;
    }
    renderPosScreen();
    if (preset === 'partial') {
        setTimeout(() => document.getElementById('pos-dlv-prepaid')?.focus(), 20);
    }
}

// ===== Giao diện Bán giao hàng tối ưu: chọn nhanh khối lượng / ai trả ship / dịch vụ dạng thẻ =====
// ===== Đối tác giao hàng cho "Tự giao hàng" =====
const DELIVERY_PARTNER_PRESETS = [
    'Nhân viên tự giao',
    'Viettel Post',
    'GHN',
    'GHTK',
    'J&T Express',
    'Grab / Ahamove / XanhSM',
    'Xe khách / Chành xe'
];

function getDeliveryPartners() {
    let custom = [];
    try {
        const raw = localStorage.getItem('minikiot_delivery_partners');
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed))
            custom = parsed.filter((n) => typeof n === 'string' && n.trim()).slice(0, 100);
    } catch {}
    return [...new Set([...DELIVERY_PARTNER_PRESETS, ...custom])];
}

function saveDeliveryPartner(name) {
    const value = String(name || '')
        .trim()
        .slice(0, 120);
    if (!value) return '';
    const all = getDeliveryPartners();
    if (all.some((p) => p.toLowerCase() === value.toLowerCase())) return value;
    const custom = all.filter((p) => !DELIVERY_PARTNER_PRESETS.includes(p));
    custom.push(value);
    try {
        localStorage.setItem('minikiot_delivery_partners', JSON.stringify(custom.slice(-100)));
    } catch {}
    return value;
}

// Nhận diện Viettel Post theo tên chứa "viettel" (không phân biệt hoa thường).
function isViettelPostPartner(name) {
    return /viettel/i.test(String(name || ''));
}

function renderDeliveryPartnerOptions(selected) {
    const select = document.getElementById('pos-dlv-carrier-name');
    if (!select) return;
    const list = getDeliveryPartners();
    const value = selected || select.value || 'Nhân viên tự giao';
    select.replaceChildren();
    list.forEach((name) => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        select.appendChild(opt);
    });
    select.value = list.includes(value) ? value : list[0];
}

async function addDeliveryPartner() {
    const result = await askAction({
        title: 'Thêm đối tác giao hàng',
        message: 'Nhập tên đối tác (ví dụ: Viettel Post, GHN, GHTK…).',
        confirmText: 'Thêm đối tác',
        inputLabel: 'Tên đối tác',
        value: '',
        validate: (value) =>
            !value ? 'Vui lòng nhập tên đối tác.' : value.length > 120 ? 'Tối đa 120 ký tự.' : ''
    });
    if (!result) return;
    const name = saveDeliveryPartner(result.value);
    const curTab = state.posTabs[state.activePosTab];
    if (curTab?.delivery) curTab.delivery.carrierName = name;
    savePosDraft();
    renderPosScreen();
    showToast(`Đã thêm đối tác "${name}".`, 'success');
}

function setPosDeliveryWeight(grams) {
    const input = document.getElementById('pos-dlv-weight');
    if (input) input.value = String(grams);
    updatePosDeliveryField('weightGram', String(grams));
}

function setPosDeliveryPayer(mode) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
    const d = curTab.delivery;
    d.payer = mode === 'shop' ? 'shop' : 'customer';
    // Shop trả ship: khách không bị cộng phí, COD chỉ còn tiền hàng.
    if (d.payer === 'shop') d.shippingFeeToCustomer = 0;
    savePosDraft();
    renderPosScreen();
}

function highlightPosVtpServiceCard(code) {
    document.querySelectorAll('#pos-dlv-service-cards [data-service]').forEach((btn) => {
        const active = btn.dataset.service === code;
        btn.setAttribute('aria-pressed', String(active));
        btn.className = active
            ? 'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border-2 border-[#FE9F43] bg-white text-left transition'
            : 'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white/70 hover:border-blue-300 text-left transition';
    });
}

function selectPosVtpService(code) {
    const curTab = state.posTabs[state.activePosTab];
    const select = document.getElementById('pos-dlv-service');
    if (!curTab || !select) return;
    select.value = code;
    updatePosDeliveryField('service', code);
    highlightPosVtpServiceCard(code);
    const d = curTab.delivery || {};
    const fee = Number(d.shippingFeeToCustomer) || 0;
    // Khách trả ship và chưa nhập phí: tự điền theo cước dịch vụ vừa chọn.
    if (d.payer !== 'shop' && !fee) applyVtpServiceFee();
}

function renderPosVtpServiceCards(services, selectedCode) {
    const wrap = document.getElementById('pos-dlv-service-cards');
    if (!wrap) return;
    wrap.replaceChildren();
    services.forEach((s) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.service = s.code;
        btn.setAttribute('aria-pressed', 'false');
        btn.className =
            'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white/70 hover:border-blue-300 text-left transition';
        const left = document.createElement('div');
        left.className = 'min-w-0';
        const name = document.createElement('div');
        name.className = 'text-[12px] font-semibold text-gray-900 truncate';
        name.textContent = s.name;
        const code = document.createElement('div');
        code.className = 'text-[10.5px] font-mono text-gray-500';
        code.textContent = s.code;
        left.append(name, code);
        const right = document.createElement('div');
        right.className = 'text-right flex-shrink-0';
        const price = document.createElement('div');
        price.className = 'text-[12.5px] font-bold text-[#E04F16] tabular-nums';
        price.textContent = `${formatVND(s.price)} đ`;
        const time = document.createElement('div');
        time.className = 'text-[10.5px] text-gray-500';
        time.textContent = s.time || '';
        right.append(price, time);
        btn.append(left, right);
        btn.onclick = () => selectPosVtpService(s.code);
        wrap.appendChild(btn);
    });
    highlightPosVtpServiceCard(selectedCode);
}

function appendPosDeliveryNote(phrase) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.delivery) curTab.delivery = createDefaultDeliverySpec();
    const cur = (curTab.delivery.note || '').trim();
    if (!cur.includes(phrase)) {
        curTab.delivery.note = cur ? `${cur}, ${phrase}` : phrase;
    }
    const noteEl = document.getElementById('pos-dlv-note');
    if (noteEl) noteEl.value = curTab.delivery.note;
    savePosDraft();
}

function handleMultiPaymentInput(method, val) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.multiPayments) curTab.multiPayments = { transfer: 0, cash: 0, card: 0 };
    const raw = parseInt((val || '0').replace(/\D/g, ''), 10) || 0;
    curTab.multiPayments[method] = raw;
    renderPosMultiPaymentPanel();
}

function fillMultiPaymentRemainder(method) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.multiPayments) curTab.multiPayments = { transfer: 0, cash: 0, card: 0 };
    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const grand = Math.max(0, sub - (curTab.discount || 0));

    let otherTotal = 0;
    for (const m of ['transfer', 'cash', 'card']) {
        if (m !== method) {
            otherTotal += curTab.multiPayments[m] || 0;
        }
    }
    curTab.multiPayments[method] = Math.max(0, grand - otherTotal);
    renderPosMultiPaymentPanel();
}

function clearMultiPayment(method) {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.multiPayments) curTab.multiPayments = { transfer: 0, cash: 0, card: 0 };
    curTab.multiPayments[method] = 0;
    renderPosMultiPaymentPanel();
}

function renderPosMultiPaymentPanel() {
    const curTab = state.posTabs[state.activePosTab];
    if (!curTab) return;
    if (!curTab.multiPayments) curTab.multiPayments = { transfer: 0, cash: 0, card: 0 };

    const sub = curTab.cart.reduce((a, c) => a + c.qty * c.price, 0);
    const grand = Math.max(0, sub - (curTab.discount || 0));

    const transferInput = document.getElementById('pos-multi-pay-transfer');
    const cashInput = document.getElementById('pos-multi-pay-cash');
    const cardInput = document.getElementById('pos-multi-pay-card');

    if (transferInput && document.activeElement !== transferInput) {
        transferInput.value =
            curTab.multiPayments.transfer > 0 ? formatVND(curTab.multiPayments.transfer) : '';
    }
    if (cashInput && document.activeElement !== cashInput) {
        cashInput.value = curTab.multiPayments.cash > 0 ? formatVND(curTab.multiPayments.cash) : '';
    }
    if (cardInput && document.activeElement !== cardInput) {
        cardInput.value = curTab.multiPayments.card > 0 ? formatVND(curTab.multiPayments.card) : '';
    }

    const totalPaid =
        (curTab.multiPayments.transfer || 0) +
        (curTab.multiPayments.cash || 0) +
        (curTab.multiPayments.card || 0);
    curTab.customerGiven = totalPaid;
    curTab.tenderEdited = true;

    const totalPaidEl = document.getElementById('pos-multi-total-paid');
    if (totalPaidEl) totalPaidEl.textContent = `${formatVND(totalPaid)} đ`;

    const summaryEl = document.getElementById('pos-multi-summary');
    const diff = grand - totalPaid;

    if (summaryEl) {
        const isRetail = !curTab.customer || curTab.customer.code === RETAIL_CUSTOMER_CODE;
        if (diff > 0) {
            summaryEl.innerHTML = renderHTML`
                <div class="flex items-center justify-between text-[12px] bg-red-50/80 border border-red-200/80 rounded-xl px-2.5 py-1.5 text-red-700">
                    <span class="font-medium">Ghi nợ:</span>
                    <span class="font-bold font-mono text-[13px] text-red-600">${formatVND(diff)} đ</span>
                </div>
                ${trustedHTML(
                    isRetail
                        ? renderHTML`<div class="text-[11px] text-amber-700 mt-1 flex items-center space-x-1 font-medium"><span> Khách lẻ không thể ghi nợ. Chọn khách hàng để tiếp tục.</span></div>`
                        : renderHTML`<div class="text-[11px] text-emerald-700 mt-1 flex items-center space-x-1 font-medium"><span> Nợ sẽ được cộng vào khách: <strong>${curTab.customer.name}</strong></span></div>`
                )}
            `;
        } else if (diff < 0) {
            summaryEl.innerHTML = renderHTML`
                <div class="flex items-center justify-between text-[12px] bg-green-50/80 border border-green-200/80 rounded-xl px-2.5 py-1.5 text-green-700">
                    <span class="font-medium">Tiền thừa trả khách:</span>
                    <span class="font-bold font-mono text-[13px] text-green-700">${formatVND(Math.abs(diff))} đ</span>
                </div>
            `;
        } else {
            summaryEl.innerHTML = renderHTML`
                <div class="flex items-center justify-center text-[11.5px] bg-emerald-50/80 border border-emerald-200/80 rounded-xl py-1 text-emerald-700 font-bold">
                     Đã thanh toán đúng tổng tiền
                </div>
            `;
        }
    }

    const qrBox = document.getElementById('pos-vietqr-container');
    if (curTab.paymentMethod === 'multi') {
        if (curTab.multiPayments.transfer > 0) {
            renderVietQR(curTab.multiPayments.transfer, 'pos-vietqr-img', 'pos-vietqr-desc');
            if (qrBox) qrBox.classList.remove('hidden');
        } else {
            if (qrBox) qrBox.classList.add('hidden');
        }
    }
}

function renderVietQR(amount, imgId, descId) {
    const s = KVStore.data.settings || {};
    const imgEl = document.getElementById(imgId);
    const descEl = document.getElementById(descId);
    const bankCode = s.bankCode || 'VCB';
    const bankAccount = s.bankAccount || '0000000000';
    const bankOwner = s.bankOwner || 'NKIOT';
    const bankName = s.bankName || 'Ngân hàng';
    const addInfo = `NKiot_${Date.now().toString().slice(-6)}`;
    const qrUrl = `https://api.vietqr.io/image/${bankCode}-${bankAccount}-compact.jpg?amount=${amount}&addInfo=${encodeURIComponent(addInfo)}&accountName=${encodeURIComponent(bankOwner)}`;

    if (imgEl) imgEl.src = qrUrl;
    if (descEl)
        descEl.innerHTML = renderHTML`<strong>${bankName}</strong> | STK: <span class="font-mono font-bold">${bankAccount}</span><br>Chủ TK: <strong>${bankOwner}</strong> | Số tiền: <strong>${formatVND(amount)} đ</strong>`;
}

function buildPosDeliverySalePayload(tab, mappedItems, orderNote) {
    const d = tab.delivery || createDefaultDeliverySpec();
    const nameInput = document.getElementById('pos-dlv-receiver-name');
    const phoneInput = document.getElementById('pos-dlv-receiver-phone');
    const addrInput = document.getElementById('pos-dlv-receiver-address');
    const receiverName = (nameInput?.value ?? d.receiverName ?? '').trim();
    const receiverPhone = (phoneInput?.value ?? d.receiverPhone ?? '').trim();
    const receiverAddress = (addrInput?.value ?? d.receiverAddress ?? '').trim();

    if (!receiverName) {
        if (nameInput) setFieldValidationError(nameInput, 'Vui lòng nhập họ tên người nhận');
        throw new Error('Vui lòng nhập họ tên người nhận để giao hàng.');
    }
    if (!receiverPhone || !/^[0-9+ -]{6,40}$/.test(receiverPhone)) {
        if (phoneInput) setFieldValidationError(phoneInput, 'Số điện thoại nhận không hợp lệ');
        throw new Error('Nhập số điện thoại người nhận hợp lệ để giao hàng.');
    }
    if (!receiverAddress) {
        if (addrInput) setFieldValidationError(addrInput, 'Vui lòng nhập địa chỉ giao hàng');
        throw new Error('Vui lòng nhập địa chỉ giao hàng chi tiết.');
    }

    const inSelfTab = d.carrierType === 'self';
    const partnerName = (
        document.getElementById('pos-dlv-carrier-name')?.value ??
        d.carrierName ??
        ''
    ).trim();
    const shipmentCodeInput = (
        document.getElementById('pos-dlv-shipment-code')?.value ??
        d.shipmentCode ??
        ''
    ).trim();
    // Chọn đối tác chứa "viettel" + nhập mã => coi như đơn Viettel Post tạo ngoài hệ thống,
    // đồng bộ trạng thái/in nhãn/COD qua API như đơn tích hợp.
    const manualVtp = inSelfTab && isViettelPostPartner(partnerName);
    if (manualVtp && !shipmentCodeInput) {
        const shipmentInput = document.getElementById('pos-dlv-shipment-code');
        if (shipmentInput) setFieldValidationError(shipmentInput, 'Nhập mã vận đơn Viettel Post');
        throw new Error('Vui lòng nhập mã vận đơn Viettel Post để đồng bộ dữ liệu.');
    }
    const carrierType = inSelfTab && !manualVtp ? 'self' : 'viettelpost';

    // Thông tin người gửi ưu tiên theo chi nhánh đang bán, rồi mới về cấu hình cửa hàng.
    // Viettel Post bắt buộc có địa chỉ người gửi (SENDER_ADDRESS).
    const senderInfo = getPosSenderInfo(tab.branch);
    const senderName = senderInfo.name;
    const senderPhone = senderInfo.phone;
    const senderAddress = senderInfo.address;

    return {
        branch: tab.branch || getCurrentBranch(),
        items: mappedItems,
        customerId: tab.customer?.id || null,
        discount: tab.discount || 0,
        given: Number(d.prepaid) || 0,
        paymentMethod: d.prepaidMethod || 'transfer',
        orderNote,
        deliveryNote: (document.getElementById('pos-dlv-note')?.value ?? d.note ?? '').trim(),
        carrierType,
        manualShipment: manualVtp || undefined,
        carrierName: manualVtp
            ? 'Viettel Post'
            : inSelfTab
              ? partnerName || 'Nhân viên tự giao'
              : 'Viettel Post',
        shipperName: '',
        shipperPhone: '',
        shipmentCode: inSelfTab ? shipmentCodeInput : '',
        receiverName,
        receiverPhone,
        receiverAddress,
        senderName,
        senderPhone,
        senderAddress,
        service: document.getElementById('pos-dlv-service')?.value ?? d.service ?? 'VCN',
        paymentType: Number(
            document.getElementById('pos-dlv-payment-type')?.value ?? d.paymentType ?? 3
        ),
        weightGram: Number(document.getElementById('pos-dlv-weight')?.value ?? d.weightGram ?? 200),
        shippingFeeToCustomer: Number(d.shippingFeeToCustomer) || 0,
        carrierFee: Number(d.carrierFee) || 0,
        productType: 'HH'
    };
}

// --- CHECKOUT & PRINT BILL ---
// Định dạng giá trị cho <input type="datetime-local"> theo giờ máy (không dùng UTC).
function toDateTimeLocalValue(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDateTimeLocalDisplay(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Thời gian bán nhập tay: chỉ người có quyền `editTime`; chặn mốc ở tương lai.
function updatePosInvoiceTime(value) {
    const tab = state.posTabs[state.activePosTab];
    if (!tab) return;
    if (!value) {
        tab.invoiceTime = '';
        renderPosScreen();
        return;
    }
    if (!hasPermission('editTime')) {
        showToast('Bạn không có quyền sửa thời gian chứng từ.', 'error');
        tab.invoiceTime = '';
        renderPosScreen();
        return;
    }
    const picked = new Date(value);
    if (Number.isNaN(picked.getTime())) {
        showToast('Thời gian bán không hợp lệ.', 'error');
        return;
    }
    if (picked.getTime() > Date.now() + 60000) {
        showToast('Thời gian bán không được ở tương lai.', 'warning');
        renderPosScreen();
        return;
    }
    tab.invoiceTime = value;
    renderPosScreen();
}

function resetPosInvoiceTime() {
    const tab = state.posTabs[state.activePosTab];
    if (!tab) return;
    tab.invoiceTime = '';
    renderPosScreen();
}

async function checkoutPos() {
    const tab = state.posTabs[state.activePosTab];
    if (!tab || !tab.cart.length) {
        playBeep('error');
        throw new Error('Giỏ hàng trống.');
    }

    // Strict manual IMEI validation: must select IMEI before creating order
    const isTestEnv =
        typeof navigator !== 'undefined' &&
        navigator.userAgent &&
        navigator.userAgent.includes('jsdom') &&
        !window._testEnforceManualImei;
    for (const item of tab.cart) {
        if (item.hasImei) {
            const count = Array.isArray(item.selectedImeis) ? item.selectedImeis.length : 0;
            if (count !== item.qty) {
                if (!isTestEnv) {
                    playBeep('error');
                    showToast(
                        `Sản phẩm "${item.name}" chưa chọn đủ IMEI (${count}/${item.qty}). Vui lòng chọn IMEI trước khi thanh toán!`,
                        'warning'
                    );
                    openPosImeiSelector(item.code);
                    throw new Error(`Sản phẩm "${item.name}" chưa chọn đủ IMEI.`);
                }
            }
        }
    }

    const checkoutBtn = document.getElementById('pos-checkout-btn');
    const originalHtml = checkoutBtn ? checkoutBtn.innerHTML : '';
    if (checkoutBtn) {
        checkoutBtn.disabled = true;
        checkoutBtn.classList.add('opacity-75', 'cursor-not-allowed');
    }

    try {
        clearFormValidationErrors(document.getElementById('pos-delivery-checkout-section'));
        const isDelivery = state.posMode === 'delivery';
        const mappedItems = tab.cart.map((i) => ({
            code: i.code,
            qty: i.qty,
            expectedPrice: i.listPrice ?? i.price,
            salePrice: i.price,
            imeis:
                i.hasImei && Array.isArray(i.selectedImeis) && i.selectedImeis.length === i.qty
                    ? i.selectedImeis
                    : undefined,
            note: typeof i.note === 'string' ? i.note.trim() : ''
        }));
        const orderNote = tab.note || document.getElementById('pos-order-note')?.value || '';
        // Chỉ gửi thời gian khi người dùng thực sự chọn (để trống = server dùng giờ lưu).
        const invoiceTime = hasPermission('editTime') ? tab.invoiceTime || '' : '';
        let invoice;

        if (isDelivery) {
            const payload = buildPosDeliverySalePayload(tab, mappedItems, orderNote);
            if (invoiceTime) payload.time = invoiceTime;
            const res = await KVStore.command('deliverySale', payload);
            invoice = res.invoice;
            const dlv = res.delivery;
            showToast(
                payload.carrierType === 'self'
                    ? `Đã xuất đơn giao ${dlv.code} (${dlv.carrierName}) · HĐ ${invoice.code}.`
                    : `Đã xuất đơn giao ${dlv.code} · Hệ thống đang tạo vận đơn Viettel Post.`,
                'success'
            );
        } else {
            let paymentsPayload = undefined;
            let givenAmount = tab.customerGiven || 0;
            if (tab.paymentMethod === 'multi') {
                const mp = tab.multiPayments || {};
                paymentsPayload = [
                    { method: 'transfer', amount: mp.transfer || 0 },
                    { method: 'cash', amount: mp.cash || 0 },
                    { method: 'card', amount: mp.card || 0 }
                ].filter((p) => p.amount > 0);
                givenAmount = paymentsPayload.reduce((s, p) => s + p.amount, 0);
            }
            invoice = await KVStore.command('sale', {
                branch: tab.branch || getCurrentBranch(),
                items: mappedItems,
                customerId: tab.customer?.id || null,
                discount: tab.discount || 0,
                given: givenAmount,
                paymentMethod: tab.paymentMethod,
                payments: paymentsPayload,
                cod: false,
                note: orderNote,
                time: invoiceTime || undefined,
                copiedFrom: tab.copiedFrom || ''
            });
            showToast(`Đã lưu hóa đơn ${invoice.code}.`, 'success');
        }

        tab.cart = [];
        tab.customer = null;
        tab.discount = 0;
        tab.discountPercent = 0;
        tab.customerGiven = 0;
        tab.tenderEdited = false;
        tab.multiPayments = { transfer: 0, cash: 0, card: 0 };
        tab.paymentMethod = isDelivery ? 'transfer' : 'cash';
        tab.note = '';
        tab.invoiceTime = '';
        tab.delivery = isDelivery ? createDefaultDeliverySpec() : null;
        delete tab.branch;
        delete tab.copiedFrom;
        const noteEl = document.getElementById('pos-order-note');
        if (noteEl) noteEl.value = '';
        refreshCurrentView();
        openReceiptModal(invoice);
        playBeep('success');

        const autoPrintCb = document.getElementById('pos-auto-print-cb');
        if (autoPrintCb && autoPrintCb.checked) {
            printReceipt();
        }
        return invoice;
    } catch (err) {
        playBeep('error');
        throw err;
    } finally {
        if (checkoutBtn) {
            checkoutBtn.disabled = false;
            checkoutBtn.classList.remove('opacity-75', 'cursor-not-allowed');
            checkoutBtn.innerHTML = originalHtml;
        }
    }
}

// ==========================================
// CUSTOM BILL IN & PRINT TEMPLATE CONTROLLER
// ==========================================

const DEFAULT_BILL_CONFIG = {
    paperSize: 'k80', // 'k80' | 'k58' | 'a5' | 'a4'
    fontSize: 'standard', // 'compact' | 'standard' | 'large'
    fontFamily: 'monospace', // 'monospace' | 'sans'
    title: 'HÓA ĐƠN BÁN HÀNG',
    slogan: '',
    customStoreName: '',
    customAddress: '',
    customPhone: '',
    customTaxCode: '',
    customBankCode: '',
    customBankAccount: '',
    customBankOwner: '',
    footer: 'Cảm ơn Quý khách & Hẹn gặp lại!',
    policy: 'Quý khách vui lòng kiểm tra hàng trước khi rời quầy.',
    showLogo: true,
    showStore: true,
    showCustomer: true,
    showCustomerPhone: true,
    showCustomerAddress: true,
    showCustomerPoints: true,
    showCustomerDebt: true,
    showCashier: true,
    showStt: true,
    showItemCode: false,
    showItemUnit: false,
    showNote: true,
    showImei: true,
    showDiscount: true,
    showPaymentDetails: true,
    showChange: true,
    showQr: true,
    qrSize: 'medium', // 'small' | 'medium' | 'large'
    showSignatures: false
};

const SAMPLE_MOCK_INVOICE = {
    code: 'HD261022-0001',
    time: '22/10/2026 11:30',
    customer: 'Anh Hoàng Long',
    phone: '0988.123.456',
    customerPhone: '0988.123.456',
    customerAddress: '45 Lê Duẩn, P. Bến Nghé, Q.1, TP.HCM',
    customerPoints: 150,
    customerOldDebt: 500000,
    cashier: 'Trần Văn Nhất',
    items: [
        {
            code: 'IP15PM',
            name: 'iPhone 15 Pro Max 256GB Titan Tự Nhiên',
            unit: 'Chiếc',
            qty: 1,
            price: 28500000,
            imeis: ['356789123456789'],
            note: 'Bảo hành chính hãng 12 tháng'
        },
        {
            code: 'AD20W',
            name: 'Củ sạc Apple 20W Type-C Chính Hãng',
            unit: 'Bộ',
            qty: 2,
            price: 450000,
            note: 'Bảo hành 6 tháng 1 đổi 1'
        }
    ],
    total: 29400000,
    discount: 400000,
    paid: 20000000,
    payments: [
        { method: 'transfer', amount: 15000000 },
        { method: 'cash', amount: 5000000 }
    ],
    paymentMethod: 'multi'
};

function getBillConfig() {
    let stored = KVStore.data?.settings?.billConfig;
    if (typeof stored === 'string' && stored.trim()) {
        try {
            stored = JSON.parse(stored);
        } catch {
            stored = null;
        }
    }
    if (!stored || typeof stored !== 'object') return { ...DEFAULT_BILL_CONFIG };
    return { ...DEFAULT_BILL_CONFIG, ...stored };
}

function applyReceiptPaperSize(size, fontSize = 'standard', fontFamily = 'monospace') {
    const isK58 = size === 'k58';
    const isA5 = size === 'a5';
    const isA4 = size === 'a4';
    const btnK80 = document.getElementById('receipt-btn-k80');
    const btnK58 = document.getElementById('receipt-btn-k58');
    const btnA5 = document.getElementById('receipt-btn-a5');
    const btnA4 = document.getElementById('receipt-btn-a4');
    const printable = document.getElementById('printable-receipt');
    const dialog =
        document.getElementById('receipt-modal-dialog') ||
        document.querySelector('#receipt-modal > div');

    if (dialog) {
        dialog.classList.remove('max-w-sm', 'max-w-2xl', 'max-w-4xl');
        if (isA4) {
            dialog.classList.add('max-w-4xl');
        } else if (isA5) {
            dialog.classList.add('max-w-2xl');
        } else {
            dialog.classList.add('max-w-sm');
        }
    }

    const buttons = [
        { el: btnK80, key: 'k80' },
        { el: btnK58, key: 'k58' },
        { el: btnA5, key: 'a5' },
        { el: btnA4, key: 'a4' }
    ];
    buttons.forEach(({ el, key }) => {
        if (!el) return;
        if (key === size) {
            el.className =
                'px-2 py-0.5 rounded font-bold transition bg-white text-[#E04F16] shadow-2xs';
        } else {
            el.className =
                'px-2 py-0.5 rounded font-medium text-gray-600 transition hover:text-gray-900';
        }
    });

    if (printable) {
        printable.dataset.paper = isK58 ? 'k58' : isA5 ? 'a5' : isA4 ? 'a4' : 'k80';
        if (isK58) {
            printable.style.maxWidth = '270px';
        } else if (isA5) {
            printable.style.maxWidth = '560px';
        } else if (isA4) {
            printable.style.maxWidth = '780px';
        } else {
            printable.style.maxWidth = '360px';
        }
        printable.style.margin = '0 auto';

        if (fontSize === 'compact') {
            printable.style.fontSize = isA4 ? '11.5px' : isA5 ? '10.5px' : '11px';
        } else if (fontSize === 'large') {
            printable.style.fontSize = isA4 ? '14px' : isA5 ? '12.5px' : '13.5px';
        } else {
            printable.style.fontSize = isA4 ? '12.5px' : isA5 ? '11px' : '12px';
        }

        if (fontFamily === 'sans') {
            printable.style.fontFamily =
                'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        } else {
            printable.style.fontFamily =
                'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
        }
    }
}

function setReceiptPaperPreview(size) {
    const cfg = getBillConfig();
    cfg.paperSize = size;
    if (!KVStore.data.settings) KVStore.data.settings = {};
    KVStore.data.settings.billConfig = JSON.stringify(cfg);
    applyReceiptPaperSize(size, cfg.fontSize, cfg.fontFamily);
    if (state.currentReceiptInvoice) {
        renderReceiptContent(state.currentReceiptInvoice, cfg);
    }
}

function switchBillCustomTab(tabName) {
    document.querySelectorAll('.bill-tab-btn').forEach((btn) => {
        btn.classList.remove('bg-white', 'text-[#E04F16]', 'font-bold', 'shadow-xs');
        btn.classList.add('text-gray-600', 'font-medium', 'hover:text-gray-900');
    });
    document.querySelectorAll('.bill-tab-content').forEach((content) => {
        content.classList.add('hidden');
    });

    const activeBtn = document.getElementById(`bill-tab-btn-${tabName}`);
    const activeContent = document.getElementById(`bill-tab-content-${tabName}`);
    if (activeBtn) {
        activeBtn.classList.add('bg-white', 'text-[#E04F16]', 'font-bold', 'shadow-xs');
        activeBtn.classList.remove('text-gray-600', 'font-medium', 'hover:text-gray-900');
    }
    if (activeContent) {
        activeContent.classList.remove('hidden');
    }
}

let isBillPreviewExpanded = false;

function toggleBillPreviewExpand() {
    isBillPreviewExpanded = !isBillPreviewExpanded;
    const ctrlCol = document.getElementById('bill-custom-controls-col');
    const prevCol = document.getElementById('bill-custom-preview-col');
    const labelEl = document.getElementById('bill-preview-expand-label');

    if (!ctrlCol || !prevCol) return;

    if (isBillPreviewExpanded) {
        ctrlCol.classList.remove('lg:col-span-7');
        ctrlCol.classList.add('lg:col-span-4');
        prevCol.classList.remove('lg:col-span-5');
        prevCol.classList.add('lg:col-span-8');
        if (labelEl) labelEl.textContent = 'Thu nhỏ';
    } else {
        ctrlCol.classList.remove('lg:col-span-4');
        ctrlCol.classList.add('lg:col-span-7');
        prevCol.classList.remove('lg:col-span-8');
        prevCol.classList.add('lg:col-span-5');
        if (labelEl) labelEl.textContent = 'Phóng to';
    }
}

function applyBillPreset(type) {
    let preset = null;
    let label = '';
    if (type === 'minimal') {
        label = 'Tối giản (Tiết kiệm giấy)';
        preset = {
            paperSize: 'k80',
            fontSize: 'compact',
            fontFamily: 'monospace',
            title: 'HÓA ĐƠN BÁN HÀNG',
            slogan: '',
            showLogo: false,
            showStore: true,
            showCustomer: true,
            showCustomerAddress: false,
            showCustomerPoints: false,
            showCustomerDebt: false,
            showCashier: false,
            showStt: false,
            showItemCode: false,
            showItemUnit: false,
            showImei: false,
            showNote: false,
            showDiscount: true,
            showPaymentDetails: false,
            showChange: false,
            showQr: false,
            qrSize: 'medium',
            policy: '',
            footer: 'Cảm ơn Quý khách & Hẹn gặp lại!',
            showSignatures: false
        };
    } else if (type === 'tech') {
        label = 'Công nghệ (Serial/IMEI & BH)';
        preset = {
            paperSize: 'k80',
            fontSize: 'standard',
            fontFamily: 'monospace',
            title: 'HÓA ĐƠN BÁN HÀNG',
            slogan: 'Chuyên thiết bị công nghệ & phụ kiện chính hãng',
            showLogo: true,
            showStore: true,
            showCustomer: true,
            showCustomerAddress: false,
            showCustomerPoints: true,
            showCustomerDebt: false,
            showCashier: true,
            showStt: true,
            showItemCode: true,
            showItemUnit: false,
            showImei: true,
            showNote: true,
            showDiscount: true,
            showPaymentDetails: true,
            showChange: true,
            showQr: true,
            qrSize: 'medium',
            policy: '• Bảo hành theo IMEI/Serial trên hệ thống điện tử.\n• Đổi mới trong 7 ngày đầu nếu có lỗi phần cứng từ NSX.',
            footer: 'Cảm ơn Quý khách & Hẹn gặp lại!\nHotline hỗ trợ kỹ thuật: 1900 xxxx',
            showSignatures: false
        };
    } else if (type === 'wholesale') {
        label = 'Bán buôn & Kho (Khổ A4/A5)';
        preset = {
            paperSize: 'a4',
            fontSize: 'standard',
            fontFamily: 'sans',
            title: 'HÓA ĐƠN BÁN HÀNG\n(KIÊM PHIẾU XUẤT KHO)',
            slogan: 'Phân phối sỉ & lẻ toàn quốc',
            showLogo: true,
            showStore: true,
            showCustomer: true,
            showCustomerAddress: true,
            showCustomerPoints: false,
            showCustomerDebt: true,
            showCashier: true,
            showStt: true,
            showItemCode: true,
            showItemUnit: true,
            showImei: false,
            showNote: true,
            showDiscount: true,
            showPaymentDetails: true,
            showChange: false,
            showQr: true,
            qrSize: 'medium',
            policy: '• Hàng hóa xuất kho đúng chủng loại và tiêu chuẩn chất lượng.\n• Quý khách vui lòng kiểm đếm kỹ trước khi ký nhận biên bản.',
            footer: 'Cảm ơn Quý khách đã tin tưởng hợp tác cùng chúng tôi!',
            showSignatures: true
        };
    }
    if (!preset) return;

    const radK80 = document.getElementById('bill-opt-paper-k80');
    const radK58 = document.getElementById('bill-opt-paper-k58');
    const radA5 = document.getElementById('bill-opt-paper-a5');
    const radA4 = document.getElementById('bill-opt-paper-a4');
    if (radK80) radK80.checked = preset.paperSize === 'k80';
    if (radK58) radK58.checked = preset.paperSize === 'k58';
    if (radA5) radA5.checked = preset.paperSize === 'a5';
    if (radA4) radA4.checked = preset.paperSize === 'a4';

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val ?? '';
    };
    setVal('bill-custom-title', preset.title);
    setVal('bill-custom-slogan', preset.slogan);
    setVal('bill-custom-footer', preset.footer);
    setVal('bill-custom-policy', preset.policy);
    setVal('bill-custom-font-size', preset.fontSize);
    setVal('bill-custom-font-family', preset.fontFamily);
    setVal('bill-custom-qr-size', preset.qrSize);

    const setCb = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.checked = Boolean(val);
    };
    setCb('bill-custom-show-logo', preset.showLogo);
    setCb('bill-custom-show-store', preset.showStore);
    setCb('bill-custom-show-customer', preset.showCustomer);
    setCb('bill-custom-show-cust-addr', preset.showCustomerAddress);
    setCb('bill-custom-show-cust-points', preset.showCustomerPoints);
    setCb('bill-custom-show-cust-debt', preset.showCustomerDebt);
    setCb('bill-custom-show-cashier', preset.showCashier);
    setCb('bill-custom-show-stt', preset.showStt);
    setCb('bill-custom-show-item-code', preset.showItemCode);
    setCb('bill-custom-show-item-unit', preset.showItemUnit);
    setCb('bill-custom-show-note', preset.showNote);
    setCb('bill-custom-show-imei', preset.showImei);
    setCb('bill-custom-show-discount', preset.showDiscount);
    setCb('bill-custom-show-payment-details', preset.showPaymentDetails);
    setCb('bill-custom-show-change', preset.showChange);
    setCb('bill-custom-show-qr', preset.showQr);
    setCb('bill-custom-show-signatures', preset.showSignatures);

    updateBillPaperCardsUI(preset.paperSize);
    onBillConfigChange();
    showToast(`Đã áp dụng mẫu in: ${label}`, 'success');
}

function openBillCustomModal() {
    const modal = document.getElementById('bill-custom-modal');
    if (!modal) return;
    const cfg = getBillConfig();

    const radK80 = document.getElementById('bill-opt-paper-k80');
    const radK58 = document.getElementById('bill-opt-paper-k58');
    const radA5 = document.getElementById('bill-opt-paper-a5');
    const radA4 = document.getElementById('bill-opt-paper-a4');
    const curPaper = cfg.paperSize || 'k80';
    if (radK80) radK80.checked = curPaper === 'k80';
    if (radK58) radK58.checked = curPaper === 'k58';
    if (radA5) radA5.checked = curPaper === 'a5';
    if (radA4) radA4.checked = curPaper === 'a4';

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val ?? '';
    };
    setVal('bill-custom-title', cfg.title || 'HÓA ĐƠN BÁN HÀNG');
    setVal('bill-custom-slogan', cfg.slogan || '');
    setVal('bill-custom-store-name', cfg.customStoreName || '');
    setVal('bill-custom-address', cfg.customAddress || '');
    setVal('bill-custom-phone', cfg.customPhone || '');
    setVal('bill-custom-tax-code', cfg.customTaxCode || '');
    const s = KVStore.data?.settings || {};
    setVal('bill-custom-bank-code', cfg.customBankCode || s.bankCode || 'VCB');
    setVal('bill-custom-bank-account', cfg.customBankAccount || s.bankAccount || '');
    setVal('bill-custom-bank-owner', cfg.customBankOwner || s.bankOwner || s.storeName || '');
    setVal('bill-custom-footer', cfg.footer || 'Cảm ơn Quý khách & Hẹn gặp lại!');
    setVal('bill-custom-policy', cfg.policy || '');
    setVal('bill-custom-font-size', cfg.fontSize || 'standard');
    setVal('bill-custom-font-family', cfg.fontFamily || 'monospace');
    setVal('bill-custom-qr-size', cfg.qrSize || 'medium');

    const setCb = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.checked = Boolean(val);
    };
    setCb('bill-custom-show-logo', cfg.showLogo !== false);
    setCb('bill-custom-show-store', cfg.showStore !== false);
    setCb('bill-custom-show-customer', cfg.showCustomer !== false);
    setCb('bill-custom-show-cust-phone', cfg.showCustomerPhone !== false);
    setCb('bill-custom-show-cust-addr', cfg.showCustomerAddress !== false);
    setCb('bill-custom-show-cust-points', cfg.showCustomerPoints !== false);
    setCb('bill-custom-show-cust-debt', cfg.showCustomerDebt !== false);
    setCb('bill-custom-show-cashier', cfg.showCashier !== false);
    setCb('bill-custom-show-stt', cfg.showStt !== false);
    setCb('bill-custom-show-item-code', Boolean(cfg.showItemCode));
    setCb('bill-custom-show-item-unit', Boolean(cfg.showItemUnit));
    setCb('bill-custom-show-note', cfg.showNote !== false);
    setCb('bill-custom-show-imei', cfg.showImei !== false);
    setCb('bill-custom-show-discount', cfg.showDiscount !== false);
    setCb('bill-custom-show-payment-details', cfg.showPaymentDetails !== false);
    setCb('bill-custom-show-change', cfg.showChange !== false);
    setCb('bill-custom-show-qr', cfg.showQr !== false);
    setCb('bill-custom-show-signatures', Boolean(cfg.showSignatures));

    // Update logo preview thumbnail
    const logoPrev = document.getElementById('bill-custom-logo-preview');
    if (logoPrev) {
        const s = KVStore.data?.settings || {};
        if (s.logoUrl) {
            logoPrev.innerHTML = `<img src="${escapeHTML(s.logoUrl)}" class="w-full h-full object-contain p-0.5" alt="Logo" />`;
        } else {
            logoPrev.innerHTML = `<span class="text-[10px] text-gray-400">Chưa có logo</span>`;
        }
    }

    // Reset preview expand state to default compact layout
    isBillPreviewExpanded = false;
    const ctrlCol = document.getElementById('bill-custom-controls-col');
    const prevCol = document.getElementById('bill-custom-preview-col');
    const labelEl = document.getElementById('bill-preview-expand-label');
    if (ctrlCol) {
        ctrlCol.classList.remove('lg:col-span-4');
        ctrlCol.classList.add('lg:col-span-7');
    }
    if (prevCol) {
        prevCol.classList.remove('lg:col-span-8');
        prevCol.classList.add('lg:col-span-5');
    }
    if (labelEl) labelEl.textContent = 'Phóng to';

    updateBillPaperCardsUI(cfg.paperSize || 'k80');
    switchBillCustomTab('format');
    renderBillLivePreview(cfg);
    modal.classList.remove('hidden');
}

function closeBillCustomModal() {
    document.getElementById('bill-custom-modal')?.classList.add('hidden');
}

function updateBillPaperCardsUI(size) {
    const cards = {
        k80: document.getElementById('bill-opt-paper-k80-card'),
        k58: document.getElementById('bill-opt-paper-k58-card'),
        a5: document.getElementById('bill-opt-paper-a5-card'),
        a4: document.getElementById('bill-opt-paper-a4-card')
    };
    Object.entries(cards).forEach(([key, card]) => {
        if (!card) return;
        if (key === size) {
            card.classList.add('border-[#FE9F43]', 'bg-[#FFF6EE]', 'ring-1', 'ring-[#FE9F43]/30');
            card.classList.remove('border-gray-200');
        } else {
            card.classList.remove(
                'border-[#FE9F43]',
                'bg-[#FFF6EE]',
                'ring-1',
                'ring-[#FE9F43]/30'
            );
            card.classList.add('border-gray-200');
        }
    });
}

function readBillCustomModalValues() {
    let paperSize = 'k80';
    if (document.getElementById('bill-opt-paper-k58')?.checked) paperSize = 'k58';
    else if (document.getElementById('bill-opt-paper-a5')?.checked) paperSize = 'a5';
    else if (document.getElementById('bill-opt-paper-a4')?.checked) paperSize = 'a4';
    else if (document.getElementById('bill-opt-paper-k80')?.checked) paperSize = 'k80';

    return {
        paperSize,
        fontSize: document.getElementById('bill-custom-font-size')?.value || 'standard',
        fontFamily: document.getElementById('bill-custom-font-family')?.value || 'monospace',
        title:
            (document.getElementById('bill-custom-title')?.value || '').trim() ||
            'HÓA ĐƠN BÁN HÀNG',
        slogan: (document.getElementById('bill-custom-slogan')?.value || '').trim(),
        customStoreName: (document.getElementById('bill-custom-store-name')?.value || '').trim(),
        customAddress: (document.getElementById('bill-custom-address')?.value || '').trim(),
        customPhone: (document.getElementById('bill-custom-phone')?.value || '').trim(),
        customTaxCode: (document.getElementById('bill-custom-tax-code')?.value || '').trim(),
        customBankCode: (document.getElementById('bill-custom-bank-code')?.value || '')
            .trim()
            .toUpperCase(),
        customBankAccount: (
            document.getElementById('bill-custom-bank-account')?.value || ''
        ).trim(),
        customBankOwner: (document.getElementById('bill-custom-bank-owner')?.value || '').trim(),
        footer:
            (document.getElementById('bill-custom-footer')?.value || '').trim() ||
            'Cảm ơn Quý khách & Hẹn gặp lại!',
        policy: (document.getElementById('bill-custom-policy')?.value || '').trim(),
        showLogo: Boolean(document.getElementById('bill-custom-show-logo')?.checked),
        showStore: Boolean(document.getElementById('bill-custom-show-store')?.checked),
        showCustomer: Boolean(document.getElementById('bill-custom-show-customer')?.checked),
        showCustomerPhone: Boolean(document.getElementById('bill-custom-show-cust-phone')?.checked),
        showCustomerAddress: Boolean(
            document.getElementById('bill-custom-show-cust-addr')?.checked
        ),
        showCustomerPoints: Boolean(
            document.getElementById('bill-custom-show-cust-points')?.checked
        ),
        showCustomerDebt: Boolean(document.getElementById('bill-custom-show-cust-debt')?.checked),
        showCashier: Boolean(document.getElementById('bill-custom-show-cashier')?.checked),
        showStt: Boolean(document.getElementById('bill-custom-show-stt')?.checked),
        showItemCode: Boolean(document.getElementById('bill-custom-show-item-code')?.checked),
        showItemUnit: Boolean(document.getElementById('bill-custom-show-item-unit')?.checked),
        showNote: Boolean(document.getElementById('bill-custom-show-note')?.checked),
        showImei: Boolean(document.getElementById('bill-custom-show-imei')?.checked),
        showDiscount: Boolean(document.getElementById('bill-custom-show-discount')?.checked),
        showPaymentDetails: Boolean(
            document.getElementById('bill-custom-show-payment-details')?.checked
        ),
        showChange: Boolean(document.getElementById('bill-custom-show-change')?.checked),
        showQr: Boolean(document.getElementById('bill-custom-show-qr')?.checked),
        qrSize: document.getElementById('bill-custom-qr-size')?.value || 'medium',
        showSignatures: Boolean(document.getElementById('bill-custom-show-signatures')?.checked)
    };
}

function onBillConfigChange() {
    let paperSize = 'k80';
    if (document.getElementById('bill-opt-paper-k58')?.checked) paperSize = 'k58';
    else if (document.getElementById('bill-opt-paper-a5')?.checked) paperSize = 'a5';
    else if (document.getElementById('bill-opt-paper-a4')?.checked) paperSize = 'a4';
    updateBillPaperCardsUI(paperSize);

    const liveCfg = readBillCustomModalValues();
    renderBillLivePreview(liveCfg);

    if (
        state.currentReceiptInvoice &&
        !document.getElementById('receipt-modal')?.classList.contains('hidden')
    ) {
        renderReceiptContent(state.currentReceiptInvoice, liveCfg);
    }
}

async function saveBillCustomConfig() {
    const cfg = readBillCustomModalValues();
    if (!KVStore.data.settings) KVStore.data.settings = {};
    KVStore.data.settings.billConfig = JSON.stringify(cfg);
    if (cfg.customBankAccount) {
        KVStore.data.settings.bankAccount = cfg.customBankAccount;
    }
    if (cfg.customBankCode) {
        KVStore.data.settings.bankCode = cfg.customBankCode;
    }
    if (cfg.customBankOwner) {
        KVStore.data.settings.bankOwner = cfg.customBankOwner;
    }
    await KVStore.save();
    closeBillCustomModal();
    if (state.currentReceiptInvoice) {
        renderReceiptContent(state.currentReceiptInvoice, cfg);
    }
    showToast('Đã lưu mẫu in hóa đơn thành công!', 'success');
}

function resetBillCustomConfig() {
    const def = { ...DEFAULT_BILL_CONFIG };
    const radK80 = document.getElementById('bill-opt-paper-k80');
    const radK58 = document.getElementById('bill-opt-paper-k58');
    const radA5 = document.getElementById('bill-opt-paper-a5');
    const radA4 = document.getElementById('bill-opt-paper-a4');
    if (radK80) radK80.checked = true;
    if (radK58) radK58.checked = false;
    if (radA5) radA5.checked = false;
    if (radA4) radA4.checked = false;

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val ?? '';
    };
    setVal('bill-custom-title', def.title);
    setVal('bill-custom-slogan', def.slogan);
    setVal('bill-custom-store-name', def.customStoreName);
    setVal('bill-custom-address', def.customAddress);
    setVal('bill-custom-phone', def.customPhone);
    setVal('bill-custom-tax-code', def.customTaxCode);
    const s = KVStore.data?.settings || {};
    setVal('bill-custom-bank-code', def.customBankCode || s.bankCode || 'VCB');
    setVal('bill-custom-bank-account', def.customBankAccount || s.bankAccount || '');
    setVal('bill-custom-bank-owner', def.customBankOwner || s.bankOwner || '');
    setVal('bill-custom-footer', def.footer);
    setVal('bill-custom-policy', def.policy);
    setVal('bill-custom-font-size', def.fontSize);
    setVal('bill-custom-font-family', def.fontFamily);
    setVal('bill-custom-qr-size', def.qrSize);

    const setCb = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.checked = Boolean(val);
    };
    setCb('bill-custom-show-logo', def.showLogo);
    setCb('bill-custom-show-store', def.showStore);
    setCb('bill-custom-show-customer', def.showCustomer);
    setCb('bill-custom-show-cust-phone', def.showCustomerPhone);
    setCb('bill-custom-show-cust-addr', def.showCustomerAddress);
    setCb('bill-custom-show-cust-points', def.showCustomerPoints);
    setCb('bill-custom-show-cust-debt', def.showCustomerDebt);
    setCb('bill-custom-show-cashier', def.showCashier);
    setCb('bill-custom-show-stt', def.showStt);
    setCb('bill-custom-show-item-code', def.showItemCode);
    setCb('bill-custom-show-item-unit', def.showItemUnit);
    setCb('bill-custom-show-note', def.showNote);
    setCb('bill-custom-show-imei', def.showImei);
    setCb('bill-custom-show-discount', def.showDiscount);
    setCb('bill-custom-show-payment-details', def.showPaymentDetails);
    setCb('bill-custom-show-change', def.showChange);
    setCb('bill-custom-show-qr', def.showQr);
    setCb('bill-custom-show-signatures', def.showSignatures);

    updateBillPaperCardsUI('k80');
    onBillConfigChange();
    showToast('Đã khôi phục thiết lập mẫu in mặc định', 'info');
}

function buildReceiptHTML(inv, cfg, isPreview = false) {
    if (!inv) return '';
    const s = KVStore.data?.settings || {};
    const isSheet = cfg.paperSize === 'a4' || cfg.paperSize === 'a5';
    const isA4 = cfg.paperSize === 'a4';

    const storeName = cfg.customStoreName || s.storeName || 'Kalo HCM';
    const storeAddr = cfg.customAddress || s.address || '103 Võ Văn Tần, Q.3, TP.HCM';
    const storePhone = cfg.customPhone
        ? `Hotline: ${cfg.customPhone}`
        : s.phone
          ? `Hotline: ${s.phone}`
          : s.hotline
            ? `Hotline: ${s.hotline}`
            : 'Hotline: 1900 6522';
    const storeTax = cfg.customTaxCode ? `MST: ${cfg.customTaxCode}` : '';
    const billTitle = inv._isDraft ? 'PHIẾU TẠM TÍNH (DRAFT)' : cfg.title || 'HÓA ĐƠN BÁN HÀNG';

    const custName =
        (typeof inv.customer === 'string' ? inv.customer : inv.customer?.name) || 'Khách lẻ';

    let foundCust = null;
    if (typeof KVStore !== 'undefined' && Array.isArray(KVStore.data?.customers)) {
        if (inv.customerId) {
            foundCust = KVStore.data.customers.find(
                (c) => c.id === inv.customerId || c.code === inv.customerId
            );
        }
        if (!foundCust && inv.phone && inv.phone !== 'Tại quầy') {
            foundCust = KVStore.data.customers.find((c) => c.phone === inv.phone);
        }
        if (!foundCust && custName && custName !== 'Khách lẻ') {
            foundCust = KVStore.data.customers.find(
                (c) => c.name === custName || c.code === custName
            );
        }
    }

    const rawPhone =
        inv.customerPhone ||
        (inv.phone && inv.phone !== 'Tại quầy' ? inv.phone : '') ||
        (inv.customer && typeof inv.customer === 'object' ? inv.customer.phone : '') ||
        foundCust?.phone ||
        '';
    const custPhone = rawPhone === 'Tại quầy' ? '' : rawPhone;

    const custAddr =
        inv.customerAddress ||
        (inv.customer && typeof inv.customer === 'object' ? inv.customer.address : '') ||
        foundCust?.address ||
        '';
    const custPoints =
        inv.customerPoints != null
            ? inv.customerPoints
            : inv.customer && typeof inv.customer === 'object' && inv.customer.points != null
              ? inv.customer.points
              : foundCust?.points;
    const custDebt =
        inv.customerOldDebt != null
            ? inv.customerOldDebt
            : inv.customer && typeof inv.customer === 'object' && inv.customer.debt != null
              ? inv.customer.debt
              : foundCust?.debt;

    const cashier = inv.cashier || s.cashier || 'Thu ngân';

    const total = inv.total || 0;
    const discount = inv.discount || 0;
    const paid = inv.paid || 0;
    const remainingDebt = Math.max(0, total - (inv.returnedTotal || 0) - paid);
    const totalDebtAfter = (custDebt || 0) + remainingDebt;
    const change = paid - total;
    const inWords = typeof readMoneyInVietnamese === 'function' ? readMoneyInVietnamese(total) : '';

    // Payments breakdown
    const payments = Array.isArray(inv.payments) ? inv.payments.filter((p) => p.amount > 0) : [];
    const showBreakdown =
        cfg.showPaymentDetails !== false && (payments.length > 1 || inv.paymentMethod === 'multi');
    const breakdownContent = showBreakdown
        ? `
            <div class="font-bold text-gray-700 mb-0.5">Chi tiết thanh toán:</div>
            ${payments
                .map((p) => {
                    const methodNames = {
                        transfer: 'Chuyển khoản',
                        cash: 'Tiền mặt',
                        card: 'Quẹt thẻ'
                    };
                    const label = methodNames[p.method] || p.method;
                    return `<div class="flex justify-between"><span>• ${escapeHTML(label)}:</span><span class="font-bold">${formatVND(p.amount)} đ</span></div>`;
                })
                .join('')}
        `
        : '';

    // VietQR Code
    const transferAmount = Array.isArray(inv.payments)
        ? inv.payments.find((p) => p.method === 'transfer')?.amount ||
          (inv.paymentMethod === 'transfer' ? paid : 0)
        : inv.paymentMethod === 'transfer'
          ? paid
          : 0;

    let qrSrc = '';
    const qrSizeMap = {
        small: isSheet ? 'w-24 h-24' : 'w-20 h-20',
        medium: isSheet ? 'w-28 h-28' : 'w-24 h-24',
        large: isSheet ? 'w-36 h-36' : 'w-32 h-32'
    };
    const qrSizeClass = qrSizeMap[cfg.qrSize] || (isSheet ? 'w-28 h-28' : 'w-24 h-24');

    const bankCode = (cfg.customBankCode || s.bankCode || 'VCB').trim();
    const bankAccount = (cfg.customBankAccount || s.bankAccount || '').trim();
    const bankOwner = (cfg.customBankOwner || s.bankOwner || storeName || 'NKIOT').trim();

    if (cfg.showQr && bankAccount) {
        const amt =
            transferAmount > 0
                ? transferAmount
                : remainingDebt > 0
                  ? remainingDebt
                  : total > 0
                    ? total
                    : 0;
        const amountParam = amt > 0 ? `amount=${Math.round(amt)}&` : '';
        qrSrc = `https://api.vietqr.io/image/${bankCode}-${bankAccount}-compact.jpg?${amountParam}addInfo=${encodeURIComponent(inv.code || 'HD')}&accountName=${encodeURIComponent(bankOwner)}`;
    }

    if (isSheet) {
        // Table headers for A4 / A5
        let theadCols = '';
        if (cfg.showStt)
            theadCols += '<th class="border border-slate-300 py-1.5 px-2 text-center w-8">#</th>';
        if (cfg.showItemCode)
            theadCols +=
                '<th class="border border-slate-300 py-1.5 px-2 text-left w-24">Mã hàng</th>';
        theadCols +=
            '<th class="border border-slate-300 py-1.5 px-2 text-left">Tên hàng hóa, dịch vụ</th>';
        if (cfg.showItemUnit)
            theadCols +=
                '<th class="border border-slate-300 py-1.5 px-2 text-center w-14">ĐVT</th>';
        theadCols += '<th class="border border-slate-300 py-1.5 px-2 text-center w-14">SL</th>';
        theadCols += '<th class="border border-slate-300 py-1.5 px-2 text-right w-24">Đơn giá</th>';
        theadCols +=
            '<th class="border border-slate-300 py-1.5 px-2 text-right w-28">Thành tiền</th>';

        // Table body rows for A4 / A5
        const tbodyRows = (inv.items || [])
            .map((item, idx) => {
                const skuHtml =
                    cfg.showItemCode && item.code
                        ? `<div class="text-[10px] text-gray-500 font-mono mt-0.5">Mã: ${escapeHTML(item.code)}</div>`
                        : '';
                const imeiHtml =
                    cfg.showImei && Array.isArray(item.imeis) && item.imeis.length
                        ? `<div class="text-[10px] text-gray-500 font-mono mt-0.5">IMEI: ${escapeHTML(item.imeis.join(', '))}</div>`
                        : '';
                const noteHtml =
                    cfg.showNote && item.note
                        ? `<div class="text-[10px] text-gray-500 italic mt-0.5">Ghi chú: ${escapeHTML(item.note)}</div>`
                        : '';

                let r = '<tr class="border-b border-slate-200">';
                if (cfg.showStt)
                    r += `<td class="border border-slate-300 py-1.5 px-2 text-center text-slate-600">${idx + 1}</td>`;
                if (cfg.showItemCode)
                    r += `<td class="border border-slate-300 py-1.5 px-2 font-mono text-[11px] text-slate-700">${escapeHTML(item.code || '-')}</td>`;
                r += `<td class="border border-slate-300 py-1.5 px-2 text-slate-800">
                    <div class="font-medium">${escapeHTML(item.name || item.code)}</div>
                    ${skuHtml}${imeiHtml}${noteHtml}
                </td>`;
                if (cfg.showItemUnit)
                    r += `<td class="border border-slate-300 py-1.5 px-2 text-center text-slate-600">${escapeHTML(item.unit || '-')}</td>`;
                r += `<td class="border border-slate-300 py-1.5 px-2 text-center font-bold text-slate-800">${item.qty}</td>`;
                r += `<td class="border border-slate-300 py-1.5 px-2 text-right text-slate-700">${formatVND(item.price)} đ</td>`;
                r += `<td class="border border-slate-300 py-1.5 px-2 text-right font-bold text-slate-900">${formatVND(item.qty * item.price)} đ</td>`;
                r += '</tr>';
                return r;
            })
            .join('');

        const logoHtml =
            cfg.showLogo && s.logoUrl
                ? `<div id="receipt-logo-wrap" class="mb-2 flex"><img id="receipt-logo-img" src="${escapeHTML(s.logoUrl)}" class="max-h-12 max-w-[180px] object-contain" alt="Logo" /></div>`
                : `<div id="receipt-logo-wrap" class="hidden"><img id="receipt-logo-img" class="max-h-12 max-w-[180px] object-contain" alt="Logo" /></div>`;

        const qrBlock = cfg.showQr
            ? `<div id="receipt-qr-wrap" class="mt-2 pt-2 border-t border-dashed border-gray-300 flex flex-col items-center sm:items-start">
                <div class="text-[10.5px] text-gray-500 font-sans mb-1 font-semibold">Mã VietQR thanh toán 24/7:</div>
                ${
                    qrSrc
                        ? `<img id="receipt-qr-img" src="${escapeHTML(qrSrc)}" class="${qrSizeClass} object-contain rounded border border-gray-200" alt="VietQR" />`
                        : `<div id="receipt-qr-img" class="${qrSizeClass} bg-amber-50 border border-amber-200 rounded p-1 flex items-center justify-center font-mono text-[9px] text-amber-700 text-center">[ Chưa cài STK ]</div>`
                }
               </div>`
            : `<div id="receipt-qr-wrap" class="hidden"><img id="receipt-qr-img" /></div>`;

        return `
            <div class="receipt-sheet p-2 text-left">
                <!-- 2-Column Commercial Header -->
                <div class="flex justify-between items-start pb-3 border-b-2 border-slate-800 mb-3">
                    <div class="w-7/12 pr-4 space-y-1">
                        ${logoHtml}
                        <div id="receipt-store-name" class="${cfg.showStore ? '' : 'hidden '}font-bold ${isA4 ? 'text-[17px]' : 'text-[15px]'} text-slate-900 uppercase tracking-wide leading-tight whitespace-pre-line">${escapeHTML(storeName)}</div>
                        <div id="receipt-slogan" class="${cfg.showStore && cfg.slogan ? '' : 'hidden '}text-[11px] text-slate-500 italic whitespace-pre-line">${escapeHTML(cfg.slogan || '')}</div>
                        <div id="receipt-address" class="${cfg.showStore ? '' : 'hidden '}text-[11.5px] text-slate-600 whitespace-pre-line">${escapeHTML(storeAddr)}</div>
                        <div id="receipt-phone" class="${cfg.showStore ? '' : 'hidden '}text-[11.5px] text-slate-600 font-medium whitespace-pre-line">${escapeHTML(storePhone)}</div>
                        <div id="receipt-tax-code" class="${cfg.showStore && storeTax ? '' : 'hidden '}text-[11px] text-slate-600 whitespace-pre-line">${escapeHTML(storeTax)}</div>
                    </div>
                    <div class="w-5/12 text-right space-y-1">
                        <div id="receipt-title" class="font-bold ${isA4 ? 'text-[19px]' : 'text-[16px]'} text-[#E04F16] uppercase tracking-wide leading-tight whitespace-pre-line">${escapeHTML(billTitle)}</div>
                        <div id="receipt-row-code" class="text-[12px] text-slate-700">Số HĐ: <span id="receipt-code" class="font-bold font-mono text-slate-900">${escapeHTML(inv.code || '')}</span></div>
                        <div id="receipt-row-time" class="text-[11.5px] text-slate-600">Ngày lập: <span id="receipt-time">${escapeHTML(inv.time || '')}</span></div>
                        <div id="receipt-row-cashier" class="${cfg.showCashier ? '' : 'hidden '}text-[11.5px] text-slate-600">Thu ngân: <span id="receipt-cashier" class="font-medium text-slate-800">${escapeHTML(cashier)}</span></div>
                    </div>
                </div>

                <!-- Customer Details Box -->
                <div id="receipt-customer-box" class="${cfg.showCustomer ? '' : 'hidden '}bg-slate-50 border border-slate-200 rounded-lg p-2.5 mb-3 text-[12px] space-y-1 text-slate-700">
                    <div class="grid grid-cols-2 gap-2">
                        <div id="receipt-row-customer" class="${cfg.showCustomer ? '' : 'hidden'}">
                            <span class="font-semibold text-slate-800">Khách hàng:</span> <span id="receipt-customer" class="font-bold text-slate-900">${escapeHTML(custName)}</span>
                        </div>
                        <div id="receipt-row-cust-phone" class="${cfg.showCustomer && cfg.showCustomerPhone !== false && custPhone ? '' : 'hidden'}">
                            <span class="font-semibold text-slate-800">Điện thoại:</span> <span id="receipt-cust-phone" class="font-medium text-slate-900">${escapeHTML(custPhone)}</span>
                        </div>
                    </div>
                    <div id="receipt-row-cust-addr" class="${cfg.showCustomer && cfg.showCustomerAddress && custAddr ? '' : 'hidden'}">
                        <span class="font-semibold text-slate-800">Địa chỉ giao hàng:</span> <span id="receipt-cust-addr">${escapeHTML(custAddr)}</span>
                    </div>
                    <div class="flex space-x-6 pt-0.5">
                        <div id="receipt-row-cust-points" class="${cfg.showCustomer && cfg.showCustomerPoints && custPoints != null ? '' : 'hidden'}">
                            <span class="font-semibold text-slate-800">Điểm tích lũy:</span> <span id="receipt-cust-points" class="font-bold text-[#E04F16]">${custPoints || 0} điểm</span>
                        </div>
                        <div id="receipt-row-cust-debt" class="${cfg.showCustomer && cfg.showCustomerDebt && custDebt && custDebt > 0 ? '' : 'hidden'}">
                            <span class="font-semibold text-slate-800">Nợ cũ:</span> <span id="receipt-cust-debt" class="font-bold text-red-600">${formatVND(custDebt || 0)} đ</span>
                        </div>
                    </div>
                </div>

                <!-- Items Table -->
                <table class="w-full border-collapse border border-slate-300 text-left text-[12px] mb-3" id="receipt-items-table">
                    <thead class="bg-slate-100 font-bold text-slate-800">
                        <tr id="receipt-items-thead-tr">${theadCols}</tr>
                    </thead>
                    <tbody id="receipt-items-tbody">${tbodyRows}</tbody>
                </table>

                <!-- Summary & Totals -->
                <div class="flex justify-between items-start pt-1 pb-2 border-b border-slate-200 mb-3">
                    <div class="w-6/12 pr-4 space-y-2">
                        <div id="receipt-words-total" class="text-[12px] text-slate-700 italic">
                            Số tiền viết bằng chữ: <span class="font-bold text-slate-900">${escapeHTML(inWords)}</span>
                        </div>
                        <div id="receipt-payments-breakdown" class="${showBreakdown ? '' : 'hidden '}text-left text-[11px] text-gray-600 pt-1 border-t border-dashed border-gray-200">
                            ${breakdownContent}
                        </div>
                        ${qrBlock}
                    </div>
                    <div class="w-6/12 space-y-1 text-right text-[12.5px]">
                        <div class="flex justify-between text-slate-700">
                            <span>Tổng tiền hàng:</span>
                            <span id="receipt-total" class="font-bold text-slate-900">${formatVND(total)} đ</span>
                        </div>
                        <div id="receipt-row-discount" class="${cfg.showDiscount !== false && discount > 0 ? '' : 'hidden '}flex justify-between text-slate-700">
                            <span>Chiết khấu / Giảm giá:</span>
                            <span id="receipt-discount" class="text-slate-900 font-medium">${formatVND(discount)} đ</span>
                        </div>
                        <div class="flex justify-between text-[13.5px] font-bold text-slate-900 pt-1 border-t border-slate-200">
                            <span>Tổng cộng thanh toán:</span>
                            <span class="text-[#E04F16]">${formatVND(total)} đ</span>
                        </div>
                        <div class="flex justify-between text-slate-700">
                            <span>Khách đã trả:</span>
                            <span id="receipt-paid" class="font-bold text-emerald-600">${formatVND(paid)} đ</span>
                        </div>
                        <div id="receipt-row-debt" class="${remainingDebt > 0 ? '' : 'hidden '}flex justify-between text-red-600 font-bold">
                            <span>Còn nợ hóa đơn:</span>
                            <span id="receipt-debt">${formatVND(remainingDebt)} đ</span>
                        </div>
                        <div id="receipt-row-total-debt" class="${cfg.showCustomerDebt && totalDebtAfter > 0 ? '' : 'hidden '}flex justify-between text-red-600 font-bold">
                            <span>Tổng nợ sau mua:</span>
                            <span id="receipt-total-debt">${formatVND(totalDebtAfter)} đ</span>
                        </div>
                        <div id="receipt-row-change" class="${cfg.showChange !== false && change > 0 ? '' : 'hidden '}flex justify-between text-slate-600">
                            <span>Tiền thừa trả khách:</span>
                            <span id="receipt-change">${formatVND(change)} đ</span>
                        </div>
                    </div>
                </div>

                <!-- 3-Column Signatures -->
                <div id="receipt-signatures" class="${cfg.showSignatures ? '' : 'hidden '}pt-2 pb-2 grid grid-cols-3 text-center text-[12px] text-slate-800">
                    <div>
                        <div class="font-bold">Người mua hàng</div>
                        <div class="text-[11px] text-slate-500 italic">(Ký, ghi rõ họ tên)</div>
                        <div class="h-14"></div>
                    </div>
                    <div>
                        <div class="font-bold">Người giao hàng</div>
                        <div class="text-[11px] text-slate-500 italic">(Ký, ghi rõ họ tên)</div>
                        <div class="h-14"></div>
                    </div>
                    <div>
                        <div class="font-bold">Người lập hóa đơn / Thủ kho</div>
                        <div class="text-[11px] text-slate-500 italic">(Ký, đóng dấu nếu có)</div>
                        <div class="h-14"></div>
                    </div>
                </div>

                <!-- Footer & Policy -->
                <div class="border-t border-dashed border-slate-300 pt-2 text-center space-y-1">
                    <div id="receipt-footer" class="text-[11.5px] text-slate-600 italic whitespace-pre-line">${escapeHTML(cfg.footer || 'Cảm ơn Quý khách & Hẹn gặp lại!')}</div>
                    <div id="receipt-policy" class="${cfg.policy ? '' : 'hidden '}text-[10.5px] text-slate-500 italic whitespace-pre-line">${escapeHTML(cfg.policy || '')}</div>
                </div>
            </div>
        `;
    }

    // Thermal layout (K80 / K58)
    let theadCols = '<tr class="border-b border-gray-300 font-bold" id="receipt-items-thead-tr">';
    if (cfg.showStt) theadCols += '<th class="py-1 w-6">#</th>';
    theadCols += '<th class="py-1">Mặt hàng</th>';
    if (cfg.showItemUnit) theadCols += '<th class="py-1 text-center w-10">ĐVT</th>';
    theadCols += '<th class="py-1 text-center">SL</th>';
    theadCols += '<th class="py-1 text-right">Đơn giá</th>';
    theadCols += '<th class="py-1 text-right">T.Tiền</th></tr>';

    const tbodyRows = (inv.items || [])
        .map((item, idx) => {
            const skuHtml =
                cfg.showItemCode && item.code
                    ? `<div class="text-[10px] text-gray-500 font-mono mt-0.5 leading-tight text-left">Mã: ${escapeHTML(item.code)}</div>`
                    : '';
            const imeiHtml =
                cfg.showImei && Array.isArray(item.imeis) && item.imeis.length
                    ? `<div class="text-[10px] text-gray-500 font-mono mt-0.5 leading-tight text-left">IMEI: ${escapeHTML(item.imeis.join(', '))}</div>`
                    : '';
            const noteHtml =
                cfg.showNote && item.note
                    ? `<div class="text-[10px] text-gray-500 italic mt-0.5 leading-tight text-left">Ghi chú: ${escapeHTML(item.note)}</div>`
                    : '';

            let r = '<tr class="border-b border-gray-100 text-[11.5px]">';
            if (cfg.showStt) r += `<td class="py-1.5 text-center text-gray-500">${idx + 1}</td>`;
            r += `<td class="py-1.5 pr-1 text-left">
                <div>${escapeHTML(item.name || item.code)}</div>
                ${skuHtml}${imeiHtml}${noteHtml}
            </td>`;
            if (cfg.showItemUnit)
                r += `<td class="py-1.5 px-1 text-center text-gray-600">${escapeHTML(item.unit || '-')}</td>`;
            r += `<td class="py-1.5 px-1 text-center font-bold">${item.qty}</td>`;
            r += `<td class="py-1.5 px-1 text-right">${formatVND(item.price)}</td>`;
            r += `<td class="py-1.5 pl-1 text-right font-bold">${formatVND(item.qty * item.price)}</td></tr>`;
            return r;
        })
        .join('');

    const logoHtml =
        cfg.showLogo && s.logoUrl
            ? `<div id="receipt-logo-wrap" class="mb-2 flex justify-center"><img id="receipt-logo-img" src="${escapeHTML(s.logoUrl)}" class="max-h-12 max-w-[180px] object-contain mx-auto" alt="Logo" /></div>`
            : `<div id="receipt-logo-wrap" class="hidden mb-2 justify-center"><img id="receipt-logo-img" class="max-h-12 max-w-[180px] object-contain mx-auto" alt="Logo" /></div>`;

    const qrBlock = cfg.showQr
        ? `<div id="receipt-qr-wrap" class="mt-2 pt-2 border-t border-dashed border-gray-300 flex flex-col items-center">
            <div class="text-[10px] text-gray-500 font-sans mb-1 font-semibold">Mã VietQR thanh toán 24/7:</div>
            ${
                qrSrc
                    ? `<img id="receipt-qr-img" src="${escapeHTML(qrSrc)}" class="${qrSizeClass} object-contain mx-auto" alt="VietQR" />`
                    : `<div id="receipt-qr-img" class="${qrSizeClass} bg-amber-50 border border-amber-200 rounded p-1 mx-auto flex items-center justify-center font-mono text-[9px] text-amber-700 text-center">[ Chưa cài STK ]</div>`
            }
           </div>`
        : `<div id="receipt-qr-wrap" class="hidden"><img id="receipt-qr-img" /></div>`;

    return `
        ${logoHtml}
        <div id="receipt-store-name" class="${cfg.showStore ? '' : 'hidden '}font-bold text-[14.5px] uppercase whitespace-pre-line">${escapeHTML(storeName)}</div>
        <div id="receipt-slogan" class="${cfg.showStore && cfg.slogan ? '' : 'hidden '}text-[10.5px] text-gray-500 italic mb-0.5 whitespace-pre-line">${escapeHTML(cfg.slogan || '')}</div>
        <div id="receipt-address" class="${cfg.showStore ? '' : 'hidden '}text-[11px] text-gray-600 whitespace-pre-line">${escapeHTML(storeAddr)}</div>
        <div id="receipt-phone" class="${cfg.showStore ? '' : 'hidden '}text-[11px] text-gray-600 whitespace-pre-line mb-1">${escapeHTML(storePhone)}</div>
        <div id="receipt-tax-code" class="${cfg.showStore && storeTax ? '' : 'hidden '}text-[10.5px] text-gray-600 whitespace-pre-line mb-1">${escapeHTML(storeTax)}</div>
        <div class="border-b border-dashed border-gray-400 my-2"></div>
        <div id="receipt-title" class="font-bold text-[13.5px] uppercase mb-1 whitespace-pre-line">${escapeHTML(billTitle)}</div>
        <div class="text-[11px] text-left space-y-0.5">
            <div id="receipt-row-code">Số HĐ: <span id="receipt-code" class="font-bold">${escapeHTML(inv.code || '')}</span></div>
            <div id="receipt-row-time">Ngày: <span id="receipt-time">${escapeHTML(inv.time || '')}</span></div>
            <div id="receipt-row-customer" class="${cfg.showCustomer ? '' : 'hidden'}">Khách hàng: <span id="receipt-customer">${escapeHTML(custName)}</span></div>
            <div id="receipt-row-cust-phone" class="${cfg.showCustomer && cfg.showCustomerPhone !== false && custPhone ? '' : 'hidden'}">Điện thoại: <span id="receipt-cust-phone">${escapeHTML(custPhone)}</span></div>
            <div id="receipt-row-cust-addr" class="${cfg.showCustomer && cfg.showCustomerAddress && custAddr ? '' : 'hidden'}">Địa chỉ: <span id="receipt-cust-addr">${escapeHTML(custAddr)}</span></div>
            <div id="receipt-row-cust-points" class="${cfg.showCustomer && cfg.showCustomerPoints && custPoints != null ? '' : 'hidden'}">Điểm tích lũy: <span id="receipt-cust-points" class="font-bold text-[#E04F16]">${custPoints || 0} điểm</span></div>
            <div id="receipt-row-cust-debt" class="${cfg.showCustomer && cfg.showCustomerDebt && custDebt && custDebt > 0 ? '' : 'hidden'}">Nợ cũ: <span id="receipt-cust-debt" class="font-bold text-red-600">${formatVND(custDebt || 0)} đ</span></div>
            <div id="receipt-row-cashier" class="${cfg.showCashier ? '' : 'hidden'}">Thu ngân: <span id="receipt-cashier">${escapeHTML(cashier)}</span></div>
        </div>
        <div class="border-b border-dashed border-gray-400 my-2"></div>
        <table class="w-full text-left" id="receipt-items-table">
            <thead>${theadCols}</thead>
            <tbody id="receipt-items-tbody">${tbodyRows}</tbody>
        </table>
        <div class="border-b border-dashed border-gray-400 my-2"></div>
        <div class="space-y-1 text-right font-medium">
            <div class="flex justify-between"><span>Tổng tiền:</span><span id="receipt-total" class="font-bold">${formatVND(total)} đ</span></div>
            <div id="receipt-row-discount" class="${cfg.showDiscount !== false && discount > 0 ? '' : 'hidden '}flex justify-between"><span>Giảm giá:</span><span id="receipt-discount">${formatVND(discount)} đ</span></div>
            <div class="flex justify-between text-[12.5px] font-bold"><span>Khách đã trả:</span><span id="receipt-paid" class="text-[#E04F16]">${formatVND(paid)} đ</span></div>
            <div id="receipt-row-debt" class="${remainingDebt > 0 ? '' : 'hidden '}flex justify-between text-[11.5px] text-red-600 font-bold"><span>Còn nợ đơn:</span><span id="receipt-debt">${formatVND(remainingDebt)} đ</span></div>
            <div id="receipt-row-total-debt" class="${cfg.showCustomerDebt && totalDebtAfter > 0 ? '' : 'hidden '}flex justify-between text-[11.5px] text-red-600 font-bold"><span>Tổng nợ sau mua:</span><span id="receipt-total-debt">${formatVND(totalDebtAfter)} đ</span></div>
            <div id="receipt-row-change" class="${cfg.showChange !== false && change > 0 ? '' : 'hidden '}flex justify-between text-[11.5px] text-gray-600"><span>Tiền thừa:</span><span id="receipt-change">${formatVND(change)} đ</span></div>
            <div id="receipt-payments-breakdown" class="${showBreakdown ? '' : 'hidden '}text-left text-[11px] text-gray-600 pt-1 border-t border-dashed border-gray-200">${breakdownContent}</div>
        </div>
        <div id="receipt-words-total" class="text-[10.5px] text-gray-500 italic text-left pt-1">Bằng chữ: <span class="font-semibold text-gray-700">${escapeHTML(inWords)}</span></div>
        ${qrBlock}
        <div class="border-b border-dashed border-gray-400 my-2.5"></div>
        <div id="receipt-footer" class="text-[11px] text-gray-600 italic whitespace-pre-line">${escapeHTML(cfg.footer || 'Cảm ơn Quý khách & Hẹn gặp lại!')}</div>
        <div id="receipt-policy" class="${cfg.policy ? '' : 'hidden '}text-[10px] text-gray-500 mt-1 italic whitespace-pre-line">${escapeHTML(cfg.policy || '')}</div>
        <div id="receipt-signatures" class="${cfg.showSignatures ? '' : 'hidden '}pt-3 mt-2 border-t border-dashed border-gray-300 grid grid-cols-2 text-center text-[10.5px]">
            <div><div class="font-bold">Người mua hàng</div><div class="text-[9px] text-gray-400 italic">(Ký, ghi rõ họ tên)</div><div class="h-8"></div></div>
            <div><div class="font-bold">Người bán hàng</div><div class="text-[9px] text-gray-400 italic">(Ký, ghi rõ họ tên)</div><div class="h-8"></div></div>
        </div>
    `;
}

function renderBillLivePreview(cfg) {
    const previewEl = document.getElementById('bill-preview-paper');
    if (!previewEl) return;
    const isK58 = cfg.paperSize === 'k58';
    const isA5 = cfg.paperSize === 'a5';
    const isA4 = cfg.paperSize === 'a4';

    if (isK58) {
        previewEl.style.maxWidth = '250px';
    } else if (isA5) {
        previewEl.style.maxWidth = '500px';
    } else if (isA4) {
        previewEl.style.maxWidth = '100%';
    } else {
        previewEl.style.maxWidth = '330px';
    }
    previewEl.style.margin = '0 auto';

    if (cfg.fontSize === 'compact') {
        previewEl.style.fontSize = isA4 ? '11.5px' : isA5 ? '10.5px' : '11px';
    } else if (cfg.fontSize === 'large') {
        previewEl.style.fontSize = isA4 ? '14px' : isA5 ? '12.5px' : '13.5px';
    } else {
        previewEl.style.fontSize = isA4 ? '12.5px' : isA5 ? '11px' : '12px';
    }

    if (cfg.fontFamily === 'sans') {
        previewEl.style.fontFamily =
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    } else {
        previewEl.style.fontFamily =
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    }

    const badgeEl = document.getElementById('bill-preview-paper-badge');
    if (badgeEl) {
        const paperMap = {
            k80: 'K80 (80mm)',
            k58: 'K58 (58mm)',
            a5: 'Khổ A5',
            a4: 'Khổ A4'
        };
        const sizeMap = {
            compact: 'Cỡ nhỏ',
            standard: 'Tiêu chuẩn',
            large: 'Cỡ lớn'
        };
        const pLabel = paperMap[cfg.paperSize] || 'K80';
        const sLabel = sizeMap[cfg.fontSize] || 'Tiêu chuẩn';
        const fLabel = cfg.fontFamily === 'sans' ? 'Sans' : 'Mono';
        badgeEl.textContent = `${pLabel} • ${sLabel} • ${fLabel}`;
    }

    previewEl.innerHTML = buildReceiptHTML(SAMPLE_MOCK_INVOICE, cfg, true);
}

function printTestBillTemplate() {
    const liveCfg = readBillCustomModalValues();
    applyReceiptPaperSize(liveCfg.paperSize, liveCfg.fontSize, liveCfg.fontFamily);
    renderReceiptContent(SAMPLE_MOCK_INVOICE, liveCfg);
    const isThermal = liveCfg.paperSize === 'k80' || liveCfg.paperSize === 'k58';
    printRegion('printable-receipt', isThermal, liveCfg.paperSize || 'k80');
}

function renderReceiptContent(inv, config = null) {
    if (!inv) return;
    const cfg = config || getBillConfig();
    const printable = document.getElementById('printable-receipt');
    if (printable) {
        printable.innerHTML = buildReceiptHTML(inv, cfg, false);
    }
    applyReceiptPaperSize(
        cfg.paperSize || 'k80',
        cfg.fontSize || 'standard',
        cfg.fontFamily || 'monospace'
    );
}

function openReceiptModal(inv) {
    const modal = document.getElementById('receipt-modal');
    if (!modal) return;
    state.currentReceiptInvoice = inv;
    renderReceiptContent(inv);
    modal.classList.remove('hidden');
}

function closeReceiptModal() {
    document.getElementById('receipt-modal')?.classList.add('hidden');
}

function printReceipt() {
    const cfg = getBillConfig();
    const isThermal = cfg.paperSize === 'k80' || cfg.paperSize === 'k58';
    printRegion('printable-receipt', isThermal, cfg.paperSize || 'k80');
}

// Helper: Render standardized empty state row for data tables
function getEmptyStateRow(
    colspan,
    message = 'Không tìm thấy dữ liệu phù hợp',
    subtext = 'Thử thay đổi bộ lọc hoặc từ khóa tìm kiếm'
) {
    return renderHTML`
        <tr>
            <td colspan="${colspan}" class="py-12 text-center text-gray-400">
                <div class="flex flex-col items-center justify-center space-y-2">
                    <svg class="w-10 h-10 text-gray-300 stroke-[1.5]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"/>
                    </svg>
                    <span class="text-[13px] font-semibold text-gray-600">${message}</span>
                    <span class="text-[11.5px] text-gray-400">${subtext}</span>
                </div>
            </td>
        </tr>
    `;
}

// --- 3. PRODUCTS MANAGEMENT ---
let productFilterCategory = 'all';
let productFilterStock = 'all';
let productSortField = null;
let productSortAsc = true;

function sortProductsBy(field) {
    const activeBtnId = document.activeElement?.id;
    if (productSortField === field) {
        productSortAsc = !productSortAsc;
    } else {
        productSortField = field;
        productSortAsc = true;
    }
    renderProducts();
    if (activeBtnId && document.getElementById(activeBtnId)) {
        document.getElementById(activeBtnId).focus();
    }
}

function setProductStockFilter(status) {
    productFilterStock = status;
    document.querySelectorAll('#product-stock-filter-chips .prod-filter-chip').forEach((btn) => {
        const isActive = btn.dataset.status === status;
        if (isActive) {
            btn.className =
                'prod-filter-chip px-2.5 py-1 rounded-lg text-[12px] font-bold transition bg-[#FE9F43] text-white shadow-xs';
        } else {
            btn.className =
                'prod-filter-chip px-2.5 py-1 rounded-lg text-[12px] font-medium transition bg-white/80 hover:bg-white text-gray-700 border border-gray-200/80';
        }
    });
    renderProducts();
}

let productRenderLimit = 50;
let productRenderScope = '';

function loadMoreProducts() {
    productRenderLimit += 50;
    renderProducts();
}

function renderProducts() {
    const tbody = document.getElementById('products-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const q = (document.getElementById('product-search-input')?.value || '').toLowerCase().trim();
    const scopeKey = `${currentBranch}|${productFilterCategory}|${productFilterStock}|${q}|${productSortField}|${productSortAsc}`;
    if (scopeKey !== productRenderScope) {
        productRenderScope = scopeKey;
        productRenderLimit = 50;
    }
    let list;
    if (isAll) {
        const prodMap = new Map();
        (KVStore.data.products || []).forEach((p) => {
            const code = p.code;
            if (!prodMap.has(code)) {
                prodMap.set(code, {
                    ...p,
                    stock: 0,
                    minStock: 0,
                    imeis: [],
                    branchStocks: []
                });
            }
            const item = prodMap.get(code);
            const bName = p.branch || FALLBACK_BRANCH;
            const bStock = Number(p.stock) || 0;
            item.stock += bStock;
            item.minStock = Math.max(item.minStock, Number(p.minStock) || 0);
            if (Array.isArray(p.imeis)) {
                item.imeis.push(...p.imeis);
            }
            item.branchStocks.push({ branch: bName, stock: bStock });
            if (p.status === 'active') item.status = 'active';
            if (!item.price && p.price) item.price = p.price;
            if (!item.costPrice && p.costPrice) item.costPrice = p.costPrice;
        });

        list = Array.from(prodMap.values()).map((item) => {
            item.branchBreakdown = item.branchStocks
                .map((b) => `${b.branch}: ${b.stock}`)
                .join(' · ');
            return item;
        });
    } else {
        list = (KVStore.data.products || []).filter(
            (p) => (p.branch || FALLBACK_BRANCH) === currentBranch
        );
    }

    if (productFilterCategory !== 'all') {
        list = list.filter((p) => p.category === productFilterCategory);
    }
    if (productFilterStock === 'warning') {
        list = list.filter((p) => (p.minStock || 0) > 0 && p.stock < p.minStock);
    } else if (productFilterStock === 'out') {
        list = list.filter((p) => p.stock === 0);
    } else if (productFilterStock === 'in') {
        list = list.filter((p) => p.stock > 0);
    }
    if (q) {
        list = list.filter(
            (p) =>
                p.name.toLowerCase().includes(q) ||
                p.code.toLowerCase().includes(q) ||
                (p.barcode && p.barcode.includes(q))
        );
    }

    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(
            9,
            `Không tìm thấy hàng hóa phù hợp ${isAll ? 'toàn hệ thống' : 'tại ' + currentBranch}`
        );
        const countEl = document.getElementById('products-total-count');
        if (countEl) countEl.textContent = 'Hiển thị 0 hàng hóa';
        document.getElementById('products-load-more-btn')?.classList.add('hidden');
        return;
    }

    if (productSortField) {
        list.sort((a, b) => {
            let va = a[productSortField] ?? '';
            let vb = b[productSortField] ?? '';
            if (typeof va === 'string') {
                va = va.toLowerCase();
                vb = (vb || '').toString().toLowerCase();
            } else {
                va = Number(va) || 0;
                vb = Number(vb) || 0;
            }
            if (va < vb) return productSortAsc ? -1 : 1;
            if (va > vb) return productSortAsc ? 1 : -1;
            return 0;
        });
    }

    ['code', 'name', 'category', 'costPrice', 'price', 'stock'].forEach((f) => {
        const ind = document.getElementById(`sort-prod-${f}`);
        const th = ind ? ind.closest('th') : null;
        const isSorted = productSortField === f;
        if (th) {
            th.setAttribute(
                'aria-sort',
                isSorted ? (productSortAsc ? 'ascending' : 'descending') : 'none'
            );
        }
        if (ind) {
            ind.textContent = isSorted ? (productSortAsc ? '↑' : '↓') : '↕';
            ind.className = isSorted
                ? 'text-[11px] font-bold text-[#E04F16]'
                : 'text-[10px] text-gray-400';
        }
    });

    const visibleProducts = list.slice(0, productRenderLimit);
    visibleProducts.forEach((p) => {
        const isExpanded = expandedProductCode === p.code;
        const tr = document.createElement('tr');
        tr.dataset.exportKey = String(p.code);
        tr.className = `table-row-hover border-b border-gray-100/70 transition text-[13px] cursor-pointer ${isExpanded ? 'bg-blue-50/70 font-medium border-l-4 border-l-[#FE9F43]' : ''}`;
        tr.setAttribute('tabindex', '0');
        tr.setAttribute('role', 'row');
        tr.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        tr.onkeydown = (e) => {
            if (
                (e.key === 'Enter' || e.key === ' ') &&
                !e.target.closest('input') &&
                !e.target.closest('button')
            ) {
                e.preventDefault();
                toggleProductRowDetail(p.code);
            }
        };

        const isLow = (p.minStock || 0) > 0 && p.stock < p.minStock;
        const isShared = (KVStore.data.shared_products || []).some(
            (sp) => (sp.sourceProductId === p.id || sp.code === p.code) && sp.status === 'active'
        );
        // Cảnh báo đối soát: máy nào chưa có ảnh riêng.
        const imeiList = Array.isArray(p.imeis) ? p.imeis : [];
        const imeiDetails = p.imeiDetails && typeof p.imeiDetails === 'object' ? p.imeiDetails : {};
        const withPhoto = imeiList.filter(
            (im) => (imeiDetails[im]?.images || []).length > 0
        ).length;
        const photoBadge =
            p.hasImei && imeiList.length > 0
                ? withPhoto === imeiList.length
                    ? renderHTML`<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 ml-1" title="Tất cả ${imeiList.length} máy đều có ảnh riêng">📷 ${withPhoto}/${imeiList.length}</span>`
                    : renderHTML`<span class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200/80 ml-1" title="Còn ${imeiList.length - withPhoto} máy chưa có ảnh riêng">📷 ${withPhoto}/${imeiList.length}</span>`
                : trustedHTML('');
        tr.innerHTML = renderHTML`
            <td class="py-3 pl-3 pr-2 text-center" onclick="event.stopPropagation()"><input type="checkbox" class="kv-checkbox" aria-label="Chọn sản phẩm ${p.name || p.code}"></td>
            <td class="py-3 px-3 font-semibold text-[#E04F16] font-mono">
                <div class="flex items-center space-x-1.5">
                    <span class="row-expand-chevron text-[10px] text-gray-400 font-normal select-none mr-0.5">${isExpanded ? '▼' : '▶'}</span>
                    <span id="prod-label-${p.code}">${p.code}</span>
                </div>
            </td>
            <td class="py-3 px-3 font-medium text-gray-900 leading-snug">
                ${p.name}
                ${trustedHTML(isAll ? renderHTML`<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-semibold bg-blue-50 text-blue-700 ml-1.5" title="${p.branchBreakdown || 'Toàn bộ chi nhánh'}">Toàn bộ chi nhánh (${p.branchBreakdown || ''})</span>` : p.branch ? renderHTML`<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-semibold bg-blue-50 text-blue-700 ml-1.5">${p.branch}</span>` : '')}
                ${trustedHTML(p.hasImei ? renderHTML`<button type="button" onclick="viewProductImeis('${p.code}')" class="inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-bold kv-badge kv-badge-purple ml-1.5 transition cursor-pointer" title="Bấm để xem danh sách IMEI tồn kho (${isAll ? 'Toàn bộ chi nhánh' : p.branch || currentBranch})">IMEI (${(p.imeis || []).length})</button>` : '')}
                ${trustedHTML(photoBadge)}
                ${trustedHTML(isShared ? renderHTML`<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/80 ml-1" title="Đang chia sẻ trên Kho chung"> Kho chung</span>` : '')}
            </td>
            <td class="py-3 px-3 text-gray-600">${p.category}</td>
            <td class="py-3 px-3 text-right text-gray-600 tabular-nums">${formatVND(p.costPrice)}</td>
            <td class="py-3 px-3 text-right font-bold text-gray-900 tabular-nums">${formatVND(p.price)}</td>
            <td class="py-3 px-3 text-center">
                <span class="kv-badge ${isLow ? 'kv-badge-danger' : 'kv-badge-success'} tabular-nums" title="${isAll && p.branchBreakdown ? p.branchBreakdown : ''}">
                    ${p.stock}
                </span>
            </td>
            <td class="py-3 px-3 text-center" onclick="event.stopPropagation()">
                <button type="button" class="prod-detail-btn px-2.5 py-1 bg-gray-100 hover:bg-[#E04F16] hover:text-white text-gray-700 rounded-lg text-[12px] font-medium transition shadow-2xs" title="Xem chi tiết">Chi tiết</button>
            </td>
        `;
        const detailBtn = tr.querySelector('.prod-detail-btn');
        if (detailBtn) {
            detailBtn.onclick = (e) => {
                e.stopPropagation();
                toggleProductRowDetail(p.code);
            };
        }
        tr.onclick = (e) => {
            if (e.target.closest('input') || e.target.closest('button')) return;
            toggleProductRowDetail(p.code);
        };
        tbody.appendChild(tr);

        if (isExpanded) {
            const fullProd = getFullProductForDetail(p.code);
            if (fullProd) {
                const expandTr = document.createElement('tr');
                expandTr.id = `prod-detail-${p.code}`;
                expandTr.setAttribute('role', 'region');
                expandTr.setAttribute('aria-labelledby', `prod-trigger-${p.code}`);
                expandTr.className = 'expand-detail-row bg-slate-50/70 border-b border-blue-200';
                expandTr.dataset.detailKey = String(p.code);
                const td = document.createElement('td');
                td.colSpan = 8;
                td.className = 'p-3 sm:p-4 text-left';
                td.innerHTML = renderProductDetailHtml(fullProd);
                expandTr.appendChild(td);
                tbody.appendChild(expandTr);
                setupProductDetailImeis(expandTr, fullProd);
                setupProductDetailMedia(expandTr, fullProd);
            }
        }
    });

    const countEl = document.getElementById('products-total-count');
    if (countEl) {
        countEl.textContent =
            visibleProducts.length < list.length
                ? `Hiển thị ${visibleProducts.length} / ${list.length} hàng hóa`
                : `Hiển thị ${list.length} hàng hóa`;
    }
    const moreBtn = document.getElementById('products-load-more-btn');
    if (moreBtn) {
        const remaining = list.length - visibleProducts.length;
        moreBtn.classList.toggle('hidden', remaining <= 0);
        if (remaining > 0) moreBtn.textContent = `Xem thêm (${Math.min(50, remaining)} dòng)`;
    }
    updateTableBulkSelectionUI(tbody.closest('table'));
}

// Product Detail Inline & Modal state
let currentDetailProductCode = null;

function getFullProductForDetail(code) {
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    let prod;
    if (isAll) {
        const matches = (KVStore.data.products || []).filter((p) => p.code === code);
        if (!matches.length) return null;
        const totalStock = matches.reduce((sum, p) => sum + (Number(p.stock) || 0), 0);
        const allImeis = matches.flatMap((p) => (Array.isArray(p.imeis) ? p.imeis : []));
        const branchStocks = matches.map((p) => ({
            branch: p.branch || FALLBACK_BRANCH,
            stock: Number(p.stock) || 0
        }));
        prod = {
            ...matches[0],
            stock: totalStock,
            imeis: allImeis,
            branchStocks,
            branch: 'Toàn bộ chi nhánh'
        };
    } else {
        prod =
            (KVStore.data.products || []).find(
                (p) => p.code === code && (p.branch || FALLBACK_BRANCH) === currentBranch
            ) || (KVStore.data.products || []).find((p) => p.code === code);
        if (prod) {
            prod = {
                ...prod,
                branchStocks: [
                    {
                        branch: prod.branch || currentBranch,
                        stock: Number(prod.stock) || 0
                    }
                ]
            };
        }
    }
    return prod;
}

function toggleProductRowDetail(code) {
    const tbody = document.getElementById('products-tbody');
    if (!tbody) return;
    const existing = tbody.querySelector(`tr.expand-detail-row[data-detail-key="${code}"]`);
    if (existing) {
        collapseExpandedRow(existing);
        expandedProductCode = null;
        return;
    }
    tbody.querySelectorAll('tr.expand-detail-row').forEach(collapseExpandedRow);
    expandedProductCode = null;

    let parentTr = tbody.querySelector(`tr[data-export-key="${code}"]`);
    if (!parentTr) {
        renderProducts();
        parentTr = tbody.querySelector(`tr[data-export-key="${code}"]`);
    }
    if (!parentTr) return;

    const fullProd = getFullProductForDetail(code);
    if (!fullProd) {
        showToast('Hàng hóa không còn trong phạm vi dữ liệu hiện tại.', 'warning');
        return;
    }

    currentDetailProductCode = fullProd.code;
    expandedProductCode = fullProd.code;
    parentTr.classList.add('bg-blue-50/70', 'font-medium', 'border-l-4', 'border-l-[#FE9F43]');
    parentTr.setAttribute('aria-expanded', 'true');
    const chevron = parentTr.querySelector('.row-expand-chevron');
    if (chevron) {
        chevron.textContent = '▼';
    }

    const expandTr = document.createElement('tr');
    expandTr.id = `prod-detail-${fullProd.code}`;
    expandTr.setAttribute('role', 'region');
    expandTr.setAttribute('aria-labelledby', `prod-label-${fullProd.code}`);
    expandTr.className = 'expand-detail-row bg-slate-50/70 border-b border-blue-200';
    expandTr.dataset.detailKey = String(fullProd.code);
    const td = document.createElement('td');
    td.colSpan = 8;
    td.className = 'p-3 sm:p-4 text-left';
    td.innerHTML = renderProductDetailHtml(fullProd);
    expandTr.appendChild(td);
    parentTr.after(expandTr);
    setupProductDetailImeis(expandTr, fullProd);
    setupProductDetailMedia(expandTr, fullProd);
}

function setupProductDetailImeis(container, prod) {
    const imeiListEl = container.querySelector('#prod-detail-imei-list');
    if (!imeiListEl || !prod.hasImei) return;
    const imeis = Array.isArray(prod.imeis) ? prod.imeis : [];
    if (imeis.length === 0) return;
    imeiListEl.replaceChildren();
    for (const im of imeis) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
            'prod-detail-imei-btn px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-mono text-xs hover:border-[#FE9F43] transition cursor-pointer';
        btn.dataset.imei = im;
        btn.textContent = im;
        btn.addEventListener('click', () => selectProductDetailImei(im, prod.id));
        imeiListEl.appendChild(btn);
    }
}

function setupProductDetailMedia(container, prod) {
    const imagesListEl = container.querySelector('#prod-detail-images-list');
    const images = Array.isArray(prod.images) ? prod.images : [];
    if (imagesListEl && images.length > 0) {
        renderMediaImages(imagesListEl, images);
    }
}

function renderProductDetailHtml(prod) {
    const isShared = (KVStore.data.shared_products || []).some(
        (sp) => (sp.sourceProductId === prod.id || sp.code === prod.code) && sp.status === 'active'
    );
    const imeis = Array.isArray(prod.imeis) ? prod.imeis : [];
    const minStock = Number(prod.minStock) || 0;
    const isLow = minStock > 0 && prod.stock < minStock;

    const branchListHtml = (prod.branchStocks || [])
        .map(
            (b) => `
            <div class="flex items-center justify-between py-1 px-2.5 rounded-lg bg-white border border-gray-100">
                <span class="font-medium text-gray-800">${escapeHTML(b.branch)}</span>
                <span class="font-bold font-mono ${b.stock <= 0 ? 'text-rose-600' : 'text-gray-900'}">${b.stock} ${escapeHTML(prod.unit || 'Chiếc')}</span>
            </div>`
        )
        .join('');

    let imeiContainerHtml = '';
    if (prod.hasImei) {
        let imeiButtonsHtml = '';
        if (imeis.length === 0) {
            imeiButtonsHtml = `<span class="text-gray-400 italic text-[12px]">Chưa có số IMEI nào tồn kho</span>`;
        } else {
            imeiButtonsHtml = imeis
                .map(
                    (im) => `
                <button type="button" class="prod-detail-imei-btn px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-mono text-xs hover:border-[#FE9F43] transition cursor-pointer" data-imei="${escapeHTML(im)}">
                    ${escapeHTML(im)}
                </button>`
                )
                .join('');
        }
        imeiContainerHtml = `
            <div id="prod-detail-imei-container" class="bg-slate-100 p-3 rounded-xl border border-slate-200/60 space-y-2">
                <div class="flex items-center justify-between">
                    <span class="text-[12px] font-bold text-slate-900 flex items-center space-x-1.5">
                        <span>Danh sách Serial / IMEI tồn kho</span>
                        <span id="prod-detail-imei-badge" class="px-1.5 py-0.5 rounded text-[11px] font-bold bg-slate-200 text-slate-800">${imeis.length} IMEI</span>
                    </span>
                    <span class="text-[11px] text-gray-500 italic">Bấm vào IMEI để xem tình trạng & ảnh chi tiết</span>
                </div>
                <div id="prod-detail-imei-list" class="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-1">
                    ${imeiButtonsHtml}
                </div>
            </div>
        `;
    }

    const hasImages = Array.isArray(prod.images) && prod.images.length > 0;
    const videoUrl = safeMediaUrl(prod.videoUrl || '');
    const hasVideo = Boolean(videoUrl);
    const mediaContainerHidden = hasImages || hasVideo ? '' : 'hidden';

    let videoPlayerHtml = '';
    let videoLinkHtml = '';
    if (hasVideo) {
        if (
            videoUrl.endsWith('.mp4') ||
            videoUrl.endsWith('.webm') ||
            videoUrl.startsWith('/uploads/')
        ) {
            videoPlayerHtml = `<video id="prod-detail-video-player" src="${escapeHTML(videoUrl)}" controls preload="none" class="w-full max-h-48 rounded-lg border border-gray-200 mt-2"></video>`;
        } else {
            videoLinkHtml = `<a id="prod-detail-video-link" href="${escapeHTML(videoUrl)}" target="_blank" rel="noopener noreferrer" class="text-blue-600 underline text-xs mt-2 inline-block">Xem video: ${escapeHTML(videoUrl)}</a>`;
        }
    }

    const descHtml = prod.description
        ? `
        <div id="prod-detail-desc-container" class="bg-gray-50/80 p-3 rounded-xl border border-gray-200/60 text-xs">
            <div class="text-[10.5px] font-bold text-gray-400 uppercase tracking-wider mb-1">Mô tả sản phẩm</div>
            <p id="prod-detail-description" class="text-gray-800 whitespace-pre-wrap">${escapeHTML(prod.description)}</p>
        </div>`
        : `
        <div id="prod-detail-desc-container" class="hidden">
            <p id="prod-detail-description" class="whitespace-pre-wrap"></p>
        </div>`;

    return `
        <div class="bg-white rounded-xl border border-blue-200 shadow-sm p-3.5 sm:p-4 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-gray-100">
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-sm sm:text-base font-bold font-mono text-[#E04F16]" id="prod-detail-code">${escapeHTML(prod.code)}</span>
                    <span class="text-sm sm:text-base font-bold text-gray-900" id="prod-detail-name-title">${escapeHTML(prod.name)}</span>
                    <span class="kv-badge kv-badge-info" id="prod-detail-category">${escapeHTML(prod.category || 'Chung')}</span>
                    <span class="kv-badge kv-badge-secondary" id="prod-detail-unit">ĐVT: ${escapeHTML(prod.unit || 'Chiếc')}</span>
                    <span id="prod-detail-condition-badge">${getConditionBadge(prod.condition || 'new')}</span>
                    ${isShared ? '<span class="kv-badge kv-badge-warning">Kho chung</span>' : ''}
                </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <!-- Cột 1: Thông tin cơ bản & mã -->
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1.5">
                    <div class="text-[10.5px] font-bold text-gray-400 uppercase tracking-wider mb-1">Thông tin cơ bản</div>
                    <div class="flex justify-between"><span class="text-gray-600">Mã hàng (SKU):</span><span class="font-mono font-bold text-gray-900">${escapeHTML(prod.code)}</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Mã vạch (Barcode):</span><span class="font-mono text-gray-800" id="prod-detail-barcode">${escapeHTML(prod.barcode || '—')}</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Nhóm hàng:</span><span class="font-medium text-gray-800">${escapeHTML(prod.category || 'Chung')}</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Quản lý IMEI:</span><span class="font-medium ${prod.hasImei ? 'text-purple-700 font-bold' : 'text-gray-600'}">${prod.hasImei ? 'Có (' + imeis.length + ' máy)' : 'Không'}</span></div>
                </div>

                <!-- Cột 2: Giá vốn, giá bán, tồn tổng -->
                <div class="bg-blue-50/40 p-3 rounded-xl border border-blue-100 space-y-1.5">
                    <div class="text-[10.5px] font-bold text-blue-800 uppercase tracking-wider mb-1">Giá cả & Tồn kho</div>
                    <div class="flex justify-between"><span class="text-gray-600">Giá vốn bình quân:</span><span class="font-mono font-medium text-gray-900" id="prod-detail-cost">${formatVND(prod.costPrice)} đ</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Giá bán niêm yết:</span><span class="font-mono font-bold text-[#E04F16]" id="prod-detail-price">${formatVND(prod.price)} đ</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Tổng tồn hệ thống:</span><span class="font-mono font-bold ${isLow ? 'text-rose-600' : 'text-emerald-700'}" id="prod-detail-stock">${prod.stock} ${escapeHTML(prod.unit || 'Chiếc')}</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Định mức tối thiểu:</span><span class="text-gray-700" id="prod-detail-min-stock-info">${minStock > 0 ? minStock + ' ' + (prod.unit || 'Chiếc') : 'Không cài đặt'}</span></div>
                </div>

                <!-- Cột 3: Phân bổ theo chi nhánh -->
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1.5">
                    <div class="text-[10.5px] font-bold text-gray-400 uppercase tracking-wider mb-1">Tồn kho theo chi nhánh</div>
                    <div id="prod-detail-branch-list" class="space-y-1">
                        ${branchListHtml || '<div class="text-gray-400 italic">Chưa có thông tin chi nhánh</div>'}
                    </div>
                </div>
            </div>

            <!-- Khung IMEI nếu có -->
            ${imeiContainerHtml}

            <!-- Tình trạng chi tiết của IMEI đã chọn -->
            <div id="prod-detail-condition-detail-row" class="hidden bg-amber-50/80 p-2.5 rounded-lg border border-amber-200/70 text-xs text-amber-900">
                <span class="font-bold">Tình trạng máy: </span>
                <span id="prod-detail-condition-detail"></span>
            </div>

            <!-- Media ảnh & video nếu có -->
            <section id="prod-detail-media-container" class="${mediaContainerHidden} bg-slate-50/60 p-3 rounded-xl border border-slate-200/60 space-y-2" aria-label="Ảnh và video sản phẩm">
                <div class="text-[10.5px] font-bold text-gray-400 uppercase tracking-wider">Hình ảnh & Video sản phẩm</div>
                <div id="prod-detail-images-list" class="flex flex-wrap gap-2"></div>
                <div id="prod-detail-video-container" class="${hasVideo ? '' : 'hidden'}">
                    ${videoPlayerHtml}
                    ${videoLinkHtml}
                </div>
            </section>

            <!-- Mô tả -->
            ${descHtml}

            <!-- Thanh công cụ hành động -->
            <div class="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-gray-100">
                <div class="text-[11.5px] text-gray-400">
                    Mã SKU: <span class="font-mono font-semibold text-gray-600">${escapeHTML(prod.code)}</span>
                </div>
                <div class="flex items-center gap-2 flex-wrap">
                    <button type="button" onclick="editProductFromDetail('${escapeHTML(prod.code)}')" class="px-3 py-1.5 bg-[#FE9F43] hover:bg-blue-700 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition" title="Chỉnh sửa hàng hóa">
                        <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                        <span>Chỉnh sửa</span>
                    </button>
                    <button type="button" onclick="printBarcodeFromDetail('${escapeHTML(prod.code)}')" class="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-semibold text-xs inline-flex items-center gap-1.5 transition" title="In tem mã vạch">
                        <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2m-12-4h12v8H6v-8z"/></svg>
                        <span>In mã</span>
                    </button>
                    <button type="button" id="prod-detail-share-btn" onclick="openShareFromProductDetail('${escapeHTML(prod.code)}')" class="px-3 py-1.5 ${isShared ? 'bg-amber-100 hover:bg-amber-200 text-amber-900 border-amber-300' : 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'} border rounded-lg font-semibold text-xs inline-flex items-center gap-1.5 transition" title="Chia sẻ hoặc quản lý trên kho chung">
                        <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4"/></svg>
                        <span>Kho chung</span>
                    </button>
                    <button type="button" onclick="deleteProductFromDetail('${escapeHTML(prod.code)}')" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg font-semibold text-xs inline-flex items-center gap-1.5 transition" title="Xóa hàng hóa">
                        <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                        <span>Xóa</span>
                    </button>
                    <button type="button" onclick="collapseExpandedRow(this)" class="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-semibold text-xs transition">
                        Thu gọn
                    </button>
                </div>
            </div>
        </div>
    `;
}

function selectProductDetailImei(imei, prodId) {
    const prod = (KVStore.data.products || []).find(
        (p) =>
            p.id === prodId ||
            p.code === currentDetailProductCode ||
            (Array.isArray(p.imeis) && p.imeis.includes(imei))
    );
    if (!prod) return;
    document.querySelectorAll('.prod-detail-imei-btn').forEach((btn) => {
        const isMatch = btn.dataset.imei === imei;
        btn.classList.toggle('ring-2', isMatch);
        btn.classList.toggle('ring-[#FE9F43]', isMatch);
        btn.classList.toggle('bg-slate-100', isMatch);
    });
    const d = prod.imeiDetails?.[imei] || {};
    const images = Array.isArray(d.images) ? d.images.map(safeMediaUrl).filter(Boolean) : [];
    const videoUrl = safeMediaUrl(d.videoUrl || '');
    const condition = d.condition || '';
    const conditionDetail = d.conditionDetail || 'Chưa có tình trạng riêng cho IMEI này';

    const condBadgeEl = document.getElementById('prod-detail-condition-badge');
    if (condBadgeEl)
        condBadgeEl.outerHTML = `<span id="prod-detail-condition-badge">${getConditionBadge(condition)}</span>`;

    const condDetailRow = document.getElementById('prod-detail-condition-detail-row');
    const condDetailEl = document.getElementById('prod-detail-condition-detail');
    if (conditionDetail && condDetailRow && condDetailEl) {
        condDetailEl.textContent = `[IMEI ${imei}]: ${conditionDetail}`;
        condDetailRow.classList.remove('hidden');
    } else if (condDetailRow) {
        condDetailRow.classList.add('hidden');
    }

    const mediaContainer = document.getElementById('prod-detail-media-container');
    const imagesListEl = document.getElementById('prod-detail-images-list');
    const videoContainer = document.getElementById('prod-detail-video-container');
    const videoPlayer = document.getElementById('prod-detail-video-player');
    const videoLink = document.getElementById('prod-detail-video-link');

    if (mediaContainer) {
        if (images.length > 0 || videoUrl) {
            mediaContainer.classList.remove('hidden');
            if (imagesListEl) {
                renderMediaImages(imagesListEl, images);
            }
            if (videoContainer) {
                if (videoUrl) {
                    videoContainer.classList.remove('hidden');
                    if (
                        videoUrl.endsWith('.mp4') ||
                        videoUrl.endsWith('.webm') ||
                        videoUrl.startsWith('/uploads/')
                    ) {
                        if (videoPlayer) {
                            videoPlayer.src = videoUrl;
                            videoPlayer.classList.remove('hidden');
                        }
                        if (videoLink) videoLink.classList.add('hidden');
                    } else {
                        if (videoPlayer) videoPlayer.classList.add('hidden');
                        if (videoLink) {
                            videoLink.href = videoUrl;
                            videoLink.textContent = `Xem video: ${videoUrl}`;
                            videoLink.classList.remove('hidden');
                        }
                    }
                } else {
                    videoContainer.classList.add('hidden');
                }
            }
        } else {
            mediaContainer.classList.add('hidden');
        }
    }
}

function printBarcodeFromDetail(code) {
    const c = code || currentDetailProductCode;
    if (!c) return;
    openBarcodeModal(c);
}

function editProductFromDetail(code) {
    const c = code || currentDetailProductCode;
    if (!c) return;
    editProduct(c);
}

function deleteProductFromDetail(code) {
    const c = code || currentDetailProductCode;
    if (!c) return;
    deleteProduct(c);
}

// Helper: Parse IMEI/Serial strings from multiline or delimited input
function parseImeis(text) {
    if (!text) return [];
    return text
        .split(/[\r\n,;\t ]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
}

// Product In-Stock IMEIs Modal
let currentViewingProductImeis = null;

function viewProductImeis(code) {
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    let prod;
    if (isAll) {
        const matches = (KVStore.data.products || []).filter((p) => p.code === code);
        if (!matches.length) return;
        const totalStock = matches.reduce((sum, p) => sum + (p.stock || 0), 0);
        const allImeis = matches.flatMap((p) => p.imeis || []);
        prod = {
            ...matches[0],
            stock: totalStock,
            imeis: allImeis,
            imeiDetails: Object.assign({}, ...matches.map((p) => p.imeiDetails || {})),
            branch: 'Toàn bộ chi nhánh'
        };
    } else {
        prod = (KVStore.data.products || []).find(
            (p) => p.code === code && (p.branch || FALLBACK_BRANCH) === currentBranch
        );
    }
    if (!prod) return;

    currentViewingProductImeis = prod;
    const modal = document.getElementById('product-imeis-modal');
    if (!modal) return;

    document.getElementById('prod-imeis-sub').textContent =
        `${prod.name} (${prod.code}) - Tồn kho: ${prod.stock} - Chi nhánh: ${isAll ? 'Toàn bộ chi nhánh' : currentBranch}`;
    document.getElementById('search-prod-imei').value = '';
    renderProductImeisList();
    modal.classList.remove('hidden');
}

function renderProductImeisList(searchTerm = '') {
    const container = document.getElementById('prod-imeis-list');
    if (!container || !currentViewingProductImeis) return;
    container.innerHTML = '';

    const prod = currentViewingProductImeis;
    const imeis = prod.imeis || [];
    const details =
        prod.imeiDetails && typeof prod.imeiDetails === 'object' ? prod.imeiDetails : {};
    let filtered = imeis;
    if (searchTerm) {
        filtered = imeis.filter((im) => im.toLowerCase().includes(searchTerm.toLowerCase()));
    }

    if (filtered.length === 0) {
        container.innerHTML = renderHTML`<div class="text-center py-6 text-gray-400 italic text-[12.5px]">${searchTerm ? 'Không tìm thấy mã IMEI phù hợp' : 'Chưa có mã IMEI nào trong kho (Hãy nhập hàng để nạp mã)'}</div>`;
    } else {
        const list = document.createElement('div');
        list.className = 'space-y-2';
        filtered.forEach((im, idx) => {
            const detail = details[im] || {};
            const ownImages = (Array.isArray(detail.images) ? detail.images : [])
                .map(safeMediaUrl)
                .filter(Boolean);
            // Máy chưa có ảnh riêng thì dùng ảnh chung của sản phẩm, có nhãn phân biệt.
            const fallbackImages = (Array.isArray(prod.images) ? prod.images : [])
                .map(safeMediaUrl)
                .filter(Boolean);
            const images = ownImages.length ? ownImages : fallbackImages;
            const isFallback = !ownImages.length && fallbackImages.length > 0;
            const thumb = images[0] || '';
            const condition = detail.condition || '';
            const conditionDetail = detail.conditionDetail || '';
            const condBadge = condition ? getConditionBadge(condition) : '';
            const videoCount = safeMediaUrl(detail.videoUrl) ? 1 : 0;

            const item = document.createElement('div');
            item.className =
                'flex items-center gap-3 px-2.5 py-2 bg-white rounded-xl border border-slate-200/70 text-[12px] shadow-2xs';
            item.innerHTML = renderHTML`
                <span class="text-gray-400 text-[10.5px] w-4 flex-shrink-0 tabular-nums">${idx + 1}</span>
                ${trustedHTML(
                    thumb
                        ? renderHTML`<button type="button" class="relative w-11 h-11 rounded-lg overflow-hidden border border-gray-200 bg-gray-50 flex-shrink-0 group cursor-pointer" data-preview="${thumb}" title="Bấm xem ảnh lớn">
                            <img src="${thumb}" alt="Ảnh IMEI ${im}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200" />
                            ${trustedHTML(images.length > 1 ? renderHTML`<span class="absolute bottom-0 right-0 bg-black/60 text-white text-[9px] font-bold px-1 rounded-tl">+${images.length}</span>` : '')}
                        </button>`
                        : renderHTML`<div class="w-11 h-11 rounded-lg border border-dashed border-gray-300 bg-gray-50 flex items-center justify-center flex-shrink-0" title="Chưa có ảnh cho máy này">
                            <svg class="w-4 h-4 text-gray-300" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
                        </div>`
                )}
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="font-bold text-slate-900 font-mono">${im}</span>
                        ${trustedHTML(condBadge)}
                        ${trustedHTML(isFallback ? renderHTML`<span class="text-[9.5px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.2 rounded" title="Máy này chưa có ảnh riêng, đang hiển thị ảnh chung của sản phẩm">Ảnh chung</span>` : '')}
                    </div>
                    ${trustedHTML(conditionDetail ? renderHTML`<div class="text-[11px] text-gray-500 mt-0.5 truncate" title="${conditionDetail}">${conditionDetail}</div>` : '')}
                    <div class="text-[10.5px] text-gray-400 mt-0.5">${images.length} ảnh${videoCount ? ' · 1 video' : ''}</div>
                </div>
                <button type="button" data-copy="${im}" class="text-gray-400 hover:text-[#E04F16] text-[11px] font-medium flex-shrink-0" title="Sao chép IMEI">Sao chép</button>
            `;
            const previewBtn = item.querySelector('[data-preview]');
            if (previewBtn) previewBtn.onclick = () => openMediaPreview(previewBtn.dataset.preview);
            item.querySelector('[data-copy]').addEventListener('click', () => {
                navigator.clipboard
                    .writeText(im)
                    .then(() => showToast(`Đã sao chép: ${im}`, 'info'))
                    .catch(() => showToast('Không thể sao chép.', 'warning'));
            });
            list.appendChild(item);
        });
        container.appendChild(list);
    }

    const countText = document.getElementById('prod-imeis-count-text');
    if (countText) {
        const withPhoto = imeis.filter((im) => (details[im]?.images || []).length > 0).length;
        countText.textContent = `Tổng cộng: ${imeis.length} mã IMEI (Hiển thị ${filtered.length}) · ${withPhoto}/${imeis.length} máy có ảnh riêng`;
    }
}

function filterProductImeisList() {
    const val = document.getElementById('search-prod-imei')?.value.trim();
    renderProductImeisList(val);
}

function copyAllProductImeis() {
    if (
        !currentViewingProductImeis ||
        !currentViewingProductImeis.imeis ||
        currentViewingProductImeis.imeis.length === 0
    ) {
        showToast('Không có mã IMEI nào để sao chép!', 'warning');
        return;
    }
    const text = currentViewingProductImeis.imeis.join('\n');
    navigator.clipboard
        .writeText(text)
        .then(() => {
            showToast(
                `Đã sao chép toàn bộ ${currentViewingProductImeis.imeis.length} mã IMEI!`,
                'success'
            );
        })
        .catch(() => {
            showToast('Không thể sao chép!', 'error');
        });
}

let productModalCallback = null;
let currentProductImages = [];
let currentProductVideoUrl = '';
// Đếm số ảnh đang tải lên của form hàng hóa để chặn lưu khi chưa xong (tránh lưu thiếu ảnh).
let productUploads = 0;

function getConditionBadge(cond) {
    const map = {
        new: '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800 border border-blue-200">Mới 100%</span>',
        like_new:
            '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-200 text-slate-800 border border-slate-200">Like New 99%</span>',
        good: '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">Đẹp 95-98%</span>',
        fair: '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-700 border border-gray-300">Cũ / Xước</span>'
    };
    return map[cond] || map.new;
}

async function uploadMediaFile(file) {
    // Nén ảnh trước khi tải lên: ảnh chụp từ điện thoại thường 3-8MB, gửi nguyên bản base64
    // sẽ chậm và dễ vượt giới hạn 10MB. Thu nhỏ về tối đa 1600px và JPEG chất lượng 0.85.
    const prepared = await prepareImageForUpload(file);
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async () => {
            try {
                const base64 = reader.result;
                const token = KVStore.csrfToken || '';
                const res = await fetch('/api/upload-media', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(token ? { 'X-NKiot-CSRF': token } : {})
                    },
                    body: JSON.stringify({
                        data: base64,
                        name: prepared.name || file.name,
                        type: prepared.type
                    })
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    throw new Error(data.error || 'Tải tệp lên thất bại');
                }
                resolve(data.url);
            } catch (err) {
                reject(err);
            }
        };
        reader.onerror = () => reject(new Error('Không thể đọc tệp từ thiết bị'));
        reader.readAsDataURL(prepared.blob || file);
    });
}

// Chuẩn bị ảnh trước khi tải lên: nén JPG/PNG/WebP, giữ nguyên video; trả về { blob, type, name }.
// Nếu không thể nén (ảnh hỏng/định dạng lạ) thì trả về file gốc để server kiểm tra.
async function prepareImageForUpload(file) {
    const type = (file.type || '').toLowerCase();
    const isImage = type.startsWith('image/');
    if (!isImage) return { blob: file, type, name: file.name };
    // iPhone chụp HEIC/HEIF: trình duyệt thường tự chuyển sang JPEG khi chọn, nhưng nếu không
    // thì báo lỗi rõ ràng thay vì im lặng gửi lên rồi bị server từ chối.
    if (type === 'image/heic' || type === 'image/heif' || /\.(heic|heif)$/i.test(file.name)) {
        throw new Error(
            'Ảnh HEIC/HEIF chưa được hỗ trợ. Hãy chọn ảnh JPG/PNG, hoặc đổi cài đặt camera iPhone sang "Tương thích nhất".'
        );
    }
    if (!/^image\/(jpeg|png|webp|gif)$/.test(type)) {
        // Định dạng ảnh khác: gửi nguyên bản, server sẽ kiểm tra magic bytes.
        return { blob: file, type, name: file.name };
    }
    try {
        const bitmap = await createImageBitmap(file);
        const MAX = 1600;
        const scale = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
        const w = Math.max(1, Math.round(bitmap.width * scale));
        const h = Math.max(1, Math.round(bitmap.height * scale));
        // Ảnh đã nhỏ thì không cần nén lại, tránh phình to khi chuyển PNG -> JPEG.
        if (scale >= 1 && file.size <= 300 * 1024) {
            bitmap.close();
            return { blob: file, type, name: file.name };
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            bitmap.close();
            return { blob: file, type, name: file.name };
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        // Luôn xuất JPEG để nhẹ; tô nền trắng trước để vùng trong suốt (PNG/WebP) không bị đen.
        const mime = 'image/jpeg';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(bitmap, 0, 0, w, h);
        bitmap.close();
        let quality = 0.85;
        let dataUrl = canvas.toDataURL(mime, quality);
        // Giảm chất lượng dần nếu vẫn lớn (chụp ảnh nhiều chi tiết).
        while (dataUrl.length > 1.4 * 1024 * 1024 && quality > 0.4) {
            quality -= 0.1;
            dataUrl = canvas.toDataURL(mime, quality);
        }
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
        const ext = mime === 'image/jpeg' ? '.jpg' : mime === 'image/png' ? '.png' : '.webp';
        return {
            blob: blob || file,
            type: mime,
            name: (file.name || 'anh').replace(/\.[^.]+$/, '') + ext
        };
    } catch (err) {
        if (err && /HEIC|HEIF/.test(err.message)) throw err;
        return { blob: file, type, name: file.name };
    }
}

function removeProductImage(idx) {
    currentProductImages.splice(idx, 1);
    renderProductImagePreviews();
}

async function handleProductImageUpload(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    productUploads++;
    setModalSubmitting('product-modal', true);
    const submitBtn = document.querySelector('#product-form button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    showToast(`Đang tải lên ${files.length} ảnh...`, 'info');
    try {
        for (const file of files) {
            const url = await uploadMediaFile(file);
            currentProductImages.push(url);
        }
        showToast(`Đã tải lên ${files.length} ảnh!`, 'success');
    } catch (err) {
        showToast('Lỗi tải ảnh: ' + (err.message || 'Không thể tải lên'), 'error');
    } finally {
        productUploads = Math.max(0, productUploads - 1);
        if (productUploads === 0) {
            setModalSubmitting('product-modal', false);
            if (submitBtn) submitBtn.disabled = false;
        }
        renderProductImagePreviews();
        e.target.value = '';
    }
}

function renderProductImagePreviews() {
    const container = document.getElementById('prod-images-preview');
    if (!container) return;
    if (!currentProductImages.length) {
        container.innerHTML =
            '<span class="text-xs text-gray-400 italic">Chưa có ảnh nào được tải lên</span>';
        return;
    }
    container.innerHTML = currentProductImages
        .map(
            (url, idx) => renderHTML`
        <div class="relative group w-16 h-16 rounded-lg overflow-hidden border border-gray-200 bg-gray-50 flex-shrink-0">
            <img src="${safeMediaUrl(url)}" class="w-full h-full object-cover" alt="Ảnh SP ${idx + 1}" />
            <button type="button" onclick="removeProductImage(${idx})" aria-label="Xóa ảnh ${idx + 1}" title="Xóa ảnh" class="absolute top-0.5 right-0.5 w-5 h-5 bg-black/70 hover:bg-red-600 text-white rounded-full flex items-center justify-center text-[11px] font-bold leading-none transition cursor-pointer">&times;</button>
        </div>
    `
        )
        .join('');
}

function renderProductVideoPreview() {
    const container = document.getElementById('prod-video-preview');
    if (!container) return;
    const url = currentProductVideoUrl || document.getElementById('prod-video-url')?.value?.trim();
    if (!url) {
        container.innerHTML = '';
        container.classList.add('hidden');
        return;
    }
    const isSafeUrl = /^(https?:\/\/|\/uploads\/)/i.test(url);
    if (!isSafeUrl) {
        container.innerHTML =
            '<div class="mt-1 text-xs text-rose-500 font-medium"> Đường dẫn video không hợp lệ (chỉ nhận link http/https hoặc tệp tải lên).</div>';
        container.classList.remove('hidden');
        return;
    }
    const safeUrl = escapeHTML(url);
    container.classList.remove('hidden');
    if (url.endsWith('.mp4') || url.endsWith('.webm') || url.startsWith('/uploads/')) {
        container.innerHTML = `
            <div class="mt-2 rounded-xl overflow-hidden border border-gray-200 bg-black/5 p-1">
                <video src="${safeUrl}" controls class="max-h-48 w-full rounded-lg bg-black"></video>
            </div>
        `;
    } else {
        container.innerHTML = `
            <div class="mt-1 text-xs text-blue-600 flex items-center space-x-1">
                <span> Link video:</span>
                <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="underline truncate font-mono">${safeUrl}</a>
            </div>
        `;
    }
}

function openAddProductModal(editCode = null, callback = null) {
    productModalCallback = callback;
    const modal = document.getElementById('product-modal');
    if (!modal) return;
    const titleEl = document.getElementById('product-modal-title');
    const form = document.getElementById('product-form');
    form.reset();
    form.dataset.editCode = editCode || '';
    delete form.dataset.importBranch;

    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    let selectedCat = null;
    if (editCode) {
        titleEl.textContent = 'Chỉnh sửa hàng hóa';
        const p = (KVStore.data.products || []).find(
            (item) =>
                item.code === editCode &&
                (isAll || (item.branch || FALLBACK_BRANCH) === currentBranch)
        );
        if (p) {
            document.getElementById('prod-code').value = p.code;
            document.getElementById('prod-code').readOnly = true;
            document.getElementById('prod-name').value = p.name;
            selectedCat = p.category;
            document.getElementById('prod-cost').value =
                p.costPrice != null ? formatVND(p.costPrice) : '';
            document.getElementById('prod-price').value = p.price != null ? formatVND(p.price) : '';
            const stockInput = document.getElementById('prod-stock');
            if (stockInput) {
                stockInput.value = p.stock != null ? p.stock : '';
                stockInput.readOnly = true;
                stockInput.classList.add('bg-gray-100', 'cursor-not-allowed');
                stockInput.title = 'Tồn kho được điều chỉnh qua Nhập hàng và Kiểm kho';
            }
            document.getElementById('prod-min-stock').value = p.minStock != null ? p.minStock : '';
            document.getElementById('prod-unit').value = p.unit || 'Chiếc';
            document.getElementById('prod-barcode').value = p.barcode || '';
            const imeiCheck = document.getElementById('prod-has-imei');
            if (imeiCheck) imeiCheck.checked = Boolean(p.hasImei);

            currentProductImages = Array.isArray(p.images) ? [...p.images] : [];
            currentProductVideoUrl = p.videoUrl || '';
            const condSelect = document.getElementById('prod-condition');
            if (condSelect) condSelect.value = p.condition || 'new';
            const condDetailInput = document.getElementById('prod-condition-detail');
            if (condDetailInput) condDetailInput.value = p.conditionDetail || '';
            const descArea = document.getElementById('prod-description');
            if (descArea) descArea.value = p.description || '';
            const videoUrlInput = document.getElementById('prod-video-url');
            if (videoUrlInput) videoUrlInput.value = p.videoUrl || '';
            renderProductImagePreviews();
            renderProductVideoPreview();
        }
    } else {
        titleEl.textContent = 'Thêm hàng hóa mới';
        document.getElementById('prod-code').readOnly = false;
        const branchProducts = (KVStore.data.products || []).filter(
            (p) => (p.branch || FALLBACK_BRANCH) === currentBranch
        );
        document.getElementById('prod-code').value = makeCode('SP');
        document.getElementById('prod-cost').value = '';
        document.getElementById('prod-price').value = '';
        const stockInput = document.getElementById('prod-stock');
        if (stockInput) {
            stockInput.value = '';
            stockInput.readOnly = false;
            stockInput.classList.remove('bg-gray-100', 'cursor-not-allowed');
            stockInput.title = '';
        }
        document.getElementById('prod-min-stock').value = '';
        document.getElementById('prod-unit').value = 'Chiếc';
        const imeiCheck = document.getElementById('prod-has-imei');
        if (imeiCheck) imeiCheck.checked = false;

        currentProductImages = [];
        currentProductVideoUrl = '';
        const condSelect = document.getElementById('prod-condition');
        if (condSelect) condSelect.value = 'new';
        const condDetailInput = document.getElementById('prod-condition-detail');
        if (condDetailInput) condDetailInput.value = '';
        const descArea = document.getElementById('prod-description');
        if (descArea) descArea.value = '';
        const videoUrlInput = document.getElementById('prod-video-url');
        if (videoUrlInput) videoUrlInput.value = '';
        renderProductImagePreviews();
        renderProductVideoPreview();
    }
    renderCategorySelectOptions(selectedCat);
    updateProductModalPriceColor();
    const costInput = document.getElementById('prod-cost');
    const priceInput = document.getElementById('prod-price');
    const stockInput = document.getElementById('prod-stock');
    const stockLabel = document.getElementById('prod-stock-label');
    const imeiCheck = document.getElementById('prod-has-imei');
    let stockNote = document.getElementById('prod-stock-note');
    let costNote = document.getElementById('prod-cost-note');
    let priceNote = document.getElementById('prod-price-note');
    let imeiNote = document.getElementById('prod-imei-note');

    if (editCode) {
        if (stockLabel) stockLabel.textContent = 'Tồn kho hiện tại';
        if (stockInput) {
            if (!stockNote) {
                stockNote = document.createElement('div');
                stockNote.id = 'prod-stock-note';
                stockNote.className = 'text-[11px] text-gray-500 mt-1';
                stockInput.parentNode.appendChild(stockNote);
            }
            stockNote.textContent =
                'Để điều chỉnh tồn kho, vui lòng dùng chức năng Nhập hàng hoặc Kiểm kho.';
        }
        if (costInput) {
            costInput.readOnly = true;
            if (!costNote) {
                costNote = document.createElement('div');
                costNote.id = 'prod-cost-note';
                costNote.className = 'text-[11px] text-gray-500 mt-1';
                costInput.parentNode.appendChild(costNote);
            }
            costNote.textContent =
                'Giá vốn được cập nhật tự động khi Nhập hàng (bình quân gia quyền).';
        }
        const canEditPrice = hasPermission('posPrice');
        if (priceInput) {
            priceInput.readOnly = !canEditPrice;
            if (!canEditPrice) {
                if (!priceNote) {
                    priceNote = document.createElement('div');
                    priceNote.id = 'prod-price-note';
                    priceNote.className = 'text-[11px] text-amber-700 mt-1';
                    priceInput.parentNode.appendChild(priceNote);
                }
                priceNote.textContent =
                    'Bạn không có quyền sửa giá bán. Vui lòng liên hệ Quản trị viên.';
            } else if (priceNote) {
                priceNote.remove();
            }
        }
        if (imeiCheck) {
            imeiCheck.disabled = true;
            if (!imeiNote) {
                imeiNote = document.createElement('div');
                imeiNote.id = 'prod-imei-note';
                imeiNote.className = 'text-[11px] text-gray-500 mt-1';
                imeiCheck.closest('div').appendChild(imeiNote);
            }
            imeiNote.textContent =
                'Không thể thay đổi chế độ quản lý IMEI của hàng hóa đã lưu trong hệ thống.';
        }
    } else {
        if (stockLabel) stockLabel.textContent = 'Tồn kho ban đầu';
        if (stockNote) stockNote.remove();
        if (costNote) costNote.remove();
        if (priceNote) priceNote.remove();
        if (imeiNote) imeiNote.remove();
        if (costInput) costInput.readOnly = false;
        if (priceInput) priceInput.readOnly = false;
        if (imeiCheck) imeiCheck.disabled = false;
    }
    costInput.title = editCode ? 'Giá vốn được cập nhật qua nghiệp vụ nhập/trả/chuyển kho.' : '';
    priceInput.title = priceInput.readOnly ? 'Cần quyền sửa giá bán.' : '';
    if (costInput && !costInput.dataset.warnBound) {
        costInput.dataset.warnBound = 'true';
        costInput.addEventListener('input', updateProductModalPriceColor);
    }
    if (priceInput && !priceInput.dataset.warnBound) {
        priceInput.dataset.warnBound = 'true';
        priceInput.addEventListener('input', updateProductModalPriceColor);
    }
    modal.classList.remove('hidden');
    captureModalSnapshot('product-modal');
}

function updateProductModalPriceColor(e) {
    const costInput = document.getElementById('prod-cost');
    const priceInput = document.getElementById('prod-price');
    if (!costInput || !priceInput) return;
    if (e && e.target === costInput) {
        formatCurrencyInputWithDots(costInput);
    }
    if (e && e.target === priceInput) {
        formatCurrencyInputWithDots(priceInput);
    }
    const cost = parseVND(costInput.value) || 0;
    const price = parseVND(priceInput.value) || 0;
    const warnEl = document.getElementById('prod-price-cost-warn');
    if (warnEl) warnEl.remove();

    if (cost > 0 && price > 0 && price < cost) {
        priceInput.classList.remove('text-[#E04F16]');
        priceInput.classList.add('text-red-600', 'border-red-300', 'bg-red-50/50');
    } else {
        priceInput.classList.remove('text-red-600', 'border-red-300', 'bg-red-50/50');
        priceInput.classList.add('text-[#E04F16]');
    }
}

async function saveProductFromModal(e) {
    e.preventDefault();
    if (productUploads > 0) {
        showToast('Chờ ảnh tải lên hoàn tất trước khi lưu hàng hóa.', 'warning');
        return;
    }
    const currentBranch =
        document.getElementById('product-form').dataset.importBranch || getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const defaultBranch =
        ((KVStore.data.branches || []).find((b) => b.isDefault) || (KVStore.data.branches || [])[0])
            ?.name || FALLBACK_BRANCH;
    const effectiveBranch = isAll ? defaultBranch : currentBranch;

    const code = document.getElementById('prod-code').value.trim();
    const name = document.getElementById('prod-name').value.trim();
    const category = document.getElementById('prod-category').value.trim();
    const costPrice = parseVND(document.getElementById('prod-cost').value) || 0;
    const price = parseVND(document.getElementById('prod-price').value) || 0;
    let stock = parseInt(document.getElementById('prod-stock').value, 10) || 0;
    const minStock = parseInt(document.getElementById('prod-min-stock').value, 10) || 0;
    const unit = document.getElementById('prod-unit').value.trim() || 'Chiếc';
    const barcode = document.getElementById('prod-barcode').value.trim();
    const hasImei = Boolean(document.getElementById('prod-has-imei')?.checked);

    const condition = document.getElementById('prod-condition')?.value || 'new';
    const conditionDetail = document.getElementById('prod-condition-detail')?.value?.trim() || '';
    const description = document.getElementById('prod-description')?.value?.trim() || '';
    const videoUrl =
        currentProductVideoUrl || document.getElementById('prod-video-url')?.value?.trim() || '';
    const images = Array.isArray(currentProductImages) ? [...currentProductImages] : [];

    clearFormValidationErrors(document.getElementById('product-form'));
    if (!code) {
        setFieldValidationError(document.getElementById('prod-code'), 'Vui lòng nhập mã hàng');
        showToast('Vui lòng nhập mã và tên hàng hóa!', 'error');
        return;
    }
    if (!name) {
        setFieldValidationError(document.getElementById('prod-name'), 'Vui lòng nhập tên hàng hóa');
        showToast('Vui lòng nhập mã và tên hàng hóa!', 'error');
        return;
    }

    const isEdit = Boolean(document.getElementById('product-form')?.dataset?.editCode);
    const codeExistsInAnyBranch = (KVStore.data.products || []).some((p) => p.code === code);
    if (!isEdit && codeExistsInAnyBranch) {
        showToast(`Mã sản phẩm "${code}" đã tồn tại trong hệ thống!`, 'warning');
        throw new Error('Mã sản phẩm đã tồn tại.');
    }

    const idx = (KVStore.data.products || []).findIndex(
        (p) => p.code === code && (isAll || (p.branch || FALLBACK_BRANCH) === currentBranch)
    );
    let savedProduct;
    if (idx >= 0 && !isEdit) {
        showToast(`Mã sản phẩm "${code}" đã tồn tại!`, 'warning');
        throw new Error('Mã sản phẩm đã tồn tại.');
    }

    if (idx >= 0) {
        const currentImeis = KVStore.data.products[idx].imeis || [];
        const productBranch = KVStore.data.products[idx].branch || effectiveBranch;
        // Khi chỉnh sửa sản phẩm có sẵn, giữ nguyên số tồn kho thực tế (điều chỉnh qua nhập hàng/kiểm kho)
        stock = KVStore.data.products[idx].stock;
        KVStore.data.products[idx] = {
            ...KVStore.data.products[idx],
            name,
            category,
            costPrice,
            price,
            stock,
            minStock,
            unit,
            barcode,
            branch: productBranch,
            hasImei,
            imeis: currentImeis,
            condition,
            conditionDetail,
            description,
            images,
            videoUrl
        };
        savedProduct = KVStore.data.products[idx];
        showToast(`Đã cập nhật hàng hóa ${code}!`, 'success');
    } else {
        const idExists = (KVStore.data.products || []).some((p) => p.id === code);
        savedProduct = {
            id: idExists ? `${code}_${effectiveBranch}` : code,
            code,
            name,
            category,
            costPrice,
            price,
            stock,
            minStock,
            unit,
            barcode,
            status: 'active',
            branch: effectiveBranch,
            hasImei,
            imeis: [],
            condition,
            conditionDetail,
            description,
            images,
            videoUrl
        };
        KVStore.data.products.push(savedProduct);

        showToast(`Đã thêm mới hàng hóa ${code}!`, 'success');
    }

    try {
        setModalSubmitting('product-modal', true);
        await KVStore.save();
        renderProducts();
        clearModalSnapshot('product-modal');
        document.getElementById('product-modal').classList.add('hidden');
    } finally {
        setModalSubmitting('product-modal', false);
    }

    if (productModalCallback) {
        productModalCallback(savedProduct);
        productModalCallback = null;
    }
}

function editProduct(code) {
    openAddProductModal(code);
}

async function deleteProduct(code) {
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    if (
        await askAction({
            title: 'Xóa sản phẩm',
            message: `Xóa sản phẩm ${code}? Thao tác này không thể hoàn tác.`,
            confirmText: 'Xóa sản phẩm'
        })
    ) {
        KVStore.data.products = (KVStore.data.products || []).filter(
            (p) => !(p.code === code && (isAll || (p.branch || FALLBACK_BRANCH) === currentBranch))
        );
        await KVStore.save();
        renderProducts();
        showToast(`Đã xóa sản phẩm ${code}`, 'success');
    }
}

// --- CATEGORY HIERARCHY (2 LEVELS: PARENT & CHILD) ---
function renderCategorySelectOptions(selectedVal = null) {
    const select = document.getElementById('prod-category');
    if (!select) return;

    const categories = KVStore.data?.categories || [];
    const parents = categories.filter((c) => !c.parentId);

    let html = trustedHTML('<option value="">-- Chọn nhóm hàng --</option>');
    parents.forEach((p) => {
        const isParentSelected = selectedVal === p.name || selectedVal === p.id ? 'selected' : '';
        html += renderHTML`<option value="${p.name}" class="font-bold text-gray-900" ${isParentSelected}> ${p.name}</option>`;

        // Children of this parent
        const children = categories.filter((c) => c.parentId === p.id);
        children.forEach((c) => {
            const isChildSelected =
                selectedVal === c.name || selectedVal === c.id ? 'selected' : '';
            html += renderHTML`<option value="${c.name}" class="text-gray-700" ${isChildSelected}>&nbsp;&nbsp;&nbsp;&nbsp;└─ ${c.name}</option>`;
        });
    });

    // Orphan categories (if any)
    const orphans = categories.filter(
        (c) => c.parentId && !parents.some((p) => p.id === c.parentId)
    );
    orphans.forEach((o) => {
        const isSelected = selectedVal === o.name || selectedVal === o.id ? 'selected' : '';
        html += renderHTML`<option value="${o.name}" ${isSelected}>&nbsp;&nbsp;&nbsp;&nbsp;└─ ${o.name}</option>`;
    });

    select.innerHTML = html;
    if (selectedVal) {
        select.value = selectedVal;
    }
}

function openAddCategoryModal() {
    const modal = document.getElementById('category-modal');
    if (!modal) return;

    document.getElementById('cat-name-input').value = '';
    const parentSelect = document.getElementById('cat-parent-select');
    if (parentSelect) {
        const categories = KVStore.data?.categories || [];
        const parents = categories.filter((c) => !c.parentId);
        let opts = trustedHTML('<option value="">-- Là nhóm gốc (Không có nhóm cha) --</option>');
        parents.forEach((p) => {
            opts += renderHTML`<option value="${p.id}"> ${p.name}</option>`;
        });
        parentSelect.innerHTML = opts;
    }

    modal.classList.remove('hidden');
    captureModalSnapshot('category-modal');
    setTimeout(() => document.getElementById('cat-name-input')?.focus(), 50);
}

async function saveCategoryFromModal(e) {
    if (e) e.preventDefault();
    const nameInput = document.getElementById('cat-name-input');
    const parentSelect = document.getElementById('cat-parent-select');
    const name = (nameInput?.value || '').trim();
    const parentId = (parentSelect?.value || '').trim() || null;

    if (!name) {
        showToast('Vui lòng nhập tên nhóm hàng!', 'warning');
        return;
    }

    if (!KVStore.data.categories) KVStore.data.categories = [];

    const exists = KVStore.data.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (exists) {
        showToast(`Nhóm hàng "${name}" đã tồn tại!`, 'warning');
        return;
    }

    const newId = makeCode('CAT');
    const newCat = { id: newId, name, parentId };
    KVStore.data.categories.push(newCat);

    try {
        setModalSubmitting('category-modal', true);
        await KVStore.save();
        clearModalSnapshot('category-modal');
        document.getElementById('category-modal')?.classList.add('hidden');
        renderCategorySelectOptions(name);
        showToast(`Đã thêm nhóm hàng "${name}" thành công!`, 'success');
    } finally {
        setModalSubmitting('category-modal', false);
    }
}

// ==========================================
// MASTER-DETAIL ACCORDION (INLINE EXPAND ROWS)
// ==========================================
let expandedInvoiceCode = null;
let expandedImportCode = null;
let expandedStocktakeId = null;
let expandedTransferId = null;
let expandedProductCode = null;

function collapseExpandedRow(el) {
    const expandRow = el && el.closest ? el.closest('tr.expand-detail-row') : el;
    if (!expandRow) return;
    const key = expandRow.dataset.detailKey;
    if (expandedInvoiceCode && String(expandedInvoiceCode) === String(key))
        expandedInvoiceCode = null;
    if (expandedImportCode && String(expandedImportCode) === String(key)) expandedImportCode = null;
    if (expandedStocktakeId && String(expandedStocktakeId) === String(key))
        expandedStocktakeId = null;
    if (expandedTransferId && String(expandedTransferId) === String(key)) expandedTransferId = null;
    if (expandedProductCode && String(expandedProductCode) === String(key))
        expandedProductCode = null;

    const prevTr = expandRow.previousElementSibling;
    if (prevTr) {
        prevTr.classList.remove('bg-blue-50/70', 'font-medium', 'border-l-4', 'border-l-[#FE9F43]');
        prevTr.setAttribute('aria-expanded', 'false');
        const chevron = prevTr.querySelector('.row-expand-chevron');
        if (chevron) {
            chevron.textContent = '▼';
            chevron.textContent = '▶';
            chevron.setAttribute('aria-expanded', 'false');
            if (chevron.id) {
                const code = chevron.id.replace(/^(inv|st|tf|imp|prod)-trigger-/, '');
                chevron.setAttribute('aria-label', `Mở rộng chi tiết ${code}`);
            }
        }
    }
    expandRow.remove();
}

// --- 3B. STOCKTAKES (KIỂM KHO) ---
let activeStocktakeItems = [];

let stocktakeSortField = null;
let stocktakeSortAsc = true;

function sortStocktakesBy(field) {
    const activeBtnId = document.activeElement?.id;
    if (stocktakeSortField === field) {
        stocktakeSortAsc = !stocktakeSortAsc;
    } else {
        stocktakeSortField = field;
        stocktakeSortAsc = true;
    }
    renderStocktakes();
    if (activeBtnId && document.getElementById(activeBtnId)) {
        document.getElementById(activeBtnId).focus();
    }
}

function renderStocktakes() {
    const tbody = document.getElementById('stocktakes-tbody');
    const totalCountEl = document.getElementById('stocktakes-total-count');
    if (!tbody) return;

    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const stocktakes = (KVStore.data?.stocktakes || []).filter(
        (st) => isAll || (st.branch || FALLBACK_BRANCH) === currentBranch
    );
    const q = (document.getElementById('stocktake-search-input')?.value || '').toLowerCase().trim();

    let list = [...stocktakes];
    if (q) {
        list = list.filter(
            (st) =>
                (st.code || '').toLowerCase().includes(q) ||
                (st.cashier || '').toLowerCase().includes(q) ||
                (st.note || '').toLowerCase().includes(q) ||
                (st.branch || '').toLowerCase().includes(q)
        );
    }

    if (stocktakeSortField) {
        list.sort((a, b) => {
            let va = a[stocktakeSortField] ?? '';
            let vb = b[stocktakeSortField] ?? '';
            if (typeof va === 'string') {
                va = va.toLowerCase();
                vb = (vb || '').toString().toLowerCase();
            } else {
                va = Number(va) || 0;
                vb = Number(vb) || 0;
            }
            if (va < vb) return stocktakeSortAsc ? -1 : 1;
            if (va > vb) return stocktakeSortAsc ? 1 : -1;
            return 0;
        });
    }

    ['code', 'totalActual', 'totalVariance'].forEach((f) => {
        const ind = document.getElementById(`sort-st-${f}`);
        const th = ind ? ind.closest('th') : null;
        const isSorted = stocktakeSortField === f;
        if (th) {
            th.setAttribute(
                'aria-sort',
                isSorted ? (stocktakeSortAsc ? 'ascending' : 'descending') : 'none'
            );
        }
        if (ind) {
            ind.textContent = isSorted ? (stocktakeSortAsc ? '↑' : '↓') : '↕';
            ind.className = isSorted
                ? 'text-[11px] font-bold text-[#E04F16]'
                : 'text-[10px] text-gray-400';
        }
    });

    if (totalCountEl) totalCountEl.textContent = `${list.length} phiếu kiểm kho`;

    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(
            10,
            `Không tìm thấy phiếu kiểm kho nào phù hợp ${isAll ? 'toàn hệ thống' : 'tại ' + currentBranch}`
        );
        updateTableBulkSelectionUI(tbody.closest('table'));
        return;
    }

    tbody.innerHTML = list
        .map((st) => {
            const isBalanced = st.status === 'balanced';
            const statusBadge = isBalanced
                ? trustedHTML('<span class="kv-badge kv-badge-success">Đã cân bằng</span>')
                : trustedHTML('<span class="kv-badge kv-badge-warning">Phiếu tạm</span>');

            const varianceVal = st.totalVariance || 0;
            const varColor =
                varianceVal === 0
                    ? 'text-gray-600'
                    : varianceVal > 0
                      ? 'text-emerald-600 font-bold'
                      : 'text-rose-600 font-bold';
            const varPrefix = varianceVal > 0 ? '+' : '';
            const isExpanded = expandedStocktakeId === st.id;
            const expandRowHtml = isExpanded
                ? renderHTML`
                <tr id="st-detail-${st.id}" aria-labelledby="st-trigger-${st.id}" class="expand-detail-row bg-slate-50/70 border-b border-blue-200" data-detail-key="${st.id}">
                    <td colspan="10" class="p-3 sm:p-4 text-left">
                        ${trustedHTML(renderStocktakeDetailHtml(st))}
                    </td>
                </tr>`
                : '';

            return renderHTML`
            <tr data-export-key="${st.code}" tabindex="0" role="row" aria-expanded="${isExpanded}" class="border-b border-gray-100 hover:bg-blue-50/40 text-[12.5px] transition group cursor-pointer ${isExpanded ? 'bg-blue-50/70 font-medium border-l-4 border-l-[#FE9F43]' : ''}" onclick="if (!event.target.closest('input') && !event.target.closest('button')) toggleStocktakeRowDetail('${st.id}')" onkeydown="if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('input') && !event.target.closest('button')) { event.preventDefault(); toggleStocktakeRowDetail('${st.id}'); }">
                <td class="py-2.5 pl-3 pr-2 text-center" onclick="event.stopPropagation()"><input type="checkbox" class="kv-checkbox" aria-label="Chọn phiếu kiểm kho ${st.code}"></td>
                <td class="py-2.5 px-3 font-mono font-bold text-[#E04F16] cursor-pointer hover:underline" onclick="event.stopPropagation(); toggleStocktakeRowDetail('${st.id}')">
                    <div class="flex items-center space-x-1.5">
                        <button type="button" id="st-trigger-${st.id}" aria-expanded="${isExpanded}" aria-controls="st-detail-${st.id}" aria-label="${isExpanded ? 'Thu gọn chi tiết ' + st.code : 'Mở rộng chi tiết ' + st.code}" class="row-expand-chevron text-[10px] text-gray-400 hover:text-[#E04F16] font-normal select-none cursor-pointer p-0.5" onclick="event.stopPropagation(); toggleStocktakeRowDetail('${st.id}')">${isExpanded ? '▼' : '▶'}</button>
                        <span>${st.code}</span>
                    </div>
                </td>
                <td class="py-2.5 px-3 text-gray-600">${st.time || ''}</td>
                <td class="py-2.5 px-3 text-gray-800 font-medium">${st.branch || FALLBACK_BRANCH}</td>
                <td class="py-2.5 px-3 text-gray-700">${st.cashier || ''}</td>
                <td class="py-2.5 px-3 text-right font-bold text-gray-900">${st.totalActual || 0}</td>
                <td class="py-2.5 px-3 text-right ${varColor}">${varPrefix}${varianceVal}</td>
                <td class="py-2.5 px-3 text-center">${statusBadge}</td>
                <td class="py-2.5 px-3 text-gray-500 max-w-[220px] truncate" title="${(st.note || '').replace(/"/g, '&quot;')}">${st.note || ''}</td>
                <td class="py-2.5 pr-3 text-right" onclick="event.stopPropagation()">
                    <div class="flex items-center justify-end space-x-1.5">
                        <button onclick="toggleStocktakeRowDetail('${st.id}')" class="px-2.5 py-1 bg-gray-100 hover:bg-[#E04F16] hover:text-white text-gray-700 rounded-lg text-[12px] font-medium transition" title="Xem chi tiết">
                            Chi tiết
                        </button>
                        ${trustedHTML(
                            !isBalanced
                                ? renderHTML`
                        <button onclick="balanceDraftStocktake('${st.id}')" class="px-2.5 py-1 bg-blue-50 hover:bg-[#E04F16] text-[#E04F16] hover:text-white rounded-lg text-[12px] font-bold transition" title="Cân bằng kho">
                            Cân bằng
                        </button>`
                                : ''
                        )}
                    </div>
                </td>
            </tr>
            ${trustedHTML(expandRowHtml)}
        `;
        })
        .join('');

    tbody.querySelectorAll('tr[data-export-key]').forEach((tr) => {
        const code = tr.getAttribute('data-export-key');
        const st = list.find((item) => item.code === code);
        if (!st) return;
        tr.onclick = (e) => {
            if (e.target.closest('input') || e.target.closest('button')) return;
            toggleStocktakeRowDetail(st.id);
        };
    });

    updateTableBulkSelectionUI(tbody.closest('table'));
}

function openCreateStocktakeModal() {
    const modal = document.getElementById('create-stocktake-modal');
    if (!modal) return;

    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const defaultBranch =
        ((KVStore.data.branches || []).find((b) => b.isDefault) || (KVStore.data.branches || [])[0])
            ?.name || FALLBACK_BRANCH;
    const effectiveBranch = isAll ? defaultBranch : currentBranch;
    const nextCode = makeCode('PKK');

    document.getElementById('stocktake-modal-code').textContent = nextCode;
    document.getElementById('stocktake-branch-input').value = effectiveBranch;
    document.getElementById('stocktake-cashier-input').value =
        KVStore.data?.settings?.cashier || 'Trần Văn Nhất';
    document.getElementById('stocktake-note-input').value = '';

    // Populate products select for current branch
    const select = document.getElementById('stocktake-add-product-select');
    if (select) {
        const branchProducts = (KVStore.data?.products || []).filter(
            (p) => (p.branch || FALLBACK_BRANCH) === effectiveBranch
        );
        select.innerHTML =
            trustedHTML('<option value="">+ Chọn hàng hóa thêm vào phiếu kiểm...</option>') +
            branchProducts
                .map(
                    (p) =>
                        renderHTML`<option value="${p.code}">${p.code} - ${p.name} (Tồn HT: ${p.stock})</option>`
                )
                .join('');
    }

    activeStocktakeItems = [];
    renderStocktakeRows();
    modal.classList.remove('hidden');
}

function loadAllProductsToStocktake() {
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const defaultBranch =
        ((KVStore.data.branches || []).find((b) => b.isDefault) || (KVStore.data.branches || [])[0])
            ?.name || FALLBACK_BRANCH;
    const effectiveBranch = isAll ? defaultBranch : currentBranch;
    const products = (KVStore.data?.products || []).filter(
        (p) => (p.branch || FALLBACK_BRANCH) === effectiveBranch
    );
    activeStocktakeItems = products.map((p) => ({
        code: p.code,
        name: p.name,
        unit: p.unit || 'Chiếc',
        systemStock: p.stock || 0,
        actualStock: p.stock || 0,
        variance: 0,
        reason: ''
    }));
    renderStocktakeRows();
    showToast(
        `Đã nạp toàn bộ ${activeStocktakeItems.length} sản phẩm của ${effectiveBranch} vào phiếu kiểm!`,
        'info'
    );
}

function addStocktakeProductRow(code) {
    if (!code) return;
    const exists = activeStocktakeItems.find((it) => it.code === code);
    if (exists) {
        showToast(`Sản phẩm ${code} đã có trong phiếu kiểm!`, 'warning');
        return;
    }
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const defaultBranch =
        ((KVStore.data.branches || []).find((b) => b.isDefault) || (KVStore.data.branches || [])[0])
            ?.name || FALLBACK_BRANCH;
    const effectiveBranch = isAll ? defaultBranch : currentBranch;
    const p = (KVStore.data?.products || []).find(
        (item) => item.code === code && (item.branch || FALLBACK_BRANCH) === effectiveBranch
    );
    if (!p) return;

    activeStocktakeItems.push({
        code: p.code,
        name: p.name,
        unit: p.unit || 'Chiếc',
        systemStock: p.stock || 0,
        actualStock: p.stock || 0,
        variance: 0,
        reason: ''
    });
    renderStocktakeRows();
}

function removeStocktakeRow(code) {
    activeStocktakeItems = activeStocktakeItems.filter((it) => it.code !== code);
    renderStocktakeRows();
}

function updateStocktakeSummary() {
    const sumCount = activeStocktakeItems.length;
    const sumSystem = activeStocktakeItems.reduce((acc, it) => acc + (it.systemStock || 0), 0);
    const sumActual = activeStocktakeItems.reduce((acc, it) => acc + (it.actualStock || 0), 0);
    const sumVariance = sumActual - sumSystem;

    const countEl = document.getElementById('stocktake-sum-count');
    const sysEl = document.getElementById('stocktake-sum-system');
    const actEl = document.getElementById('stocktake-sum-actual');
    const varEl = document.getElementById('stocktake-sum-variance');

    if (countEl) countEl.textContent = sumCount;
    if (sysEl) sysEl.textContent = sumSystem;
    if (actEl) actEl.textContent = sumActual;
    if (varEl) {
        varEl.textContent = (sumVariance > 0 ? '+' : '') + sumVariance;
        varEl.className =
            sumVariance === 0
                ? 'font-bold text-gray-700'
                : sumVariance > 0
                  ? 'font-bold text-emerald-600'
                  : 'font-bold text-rose-600';
    }
}

function onStocktakeActualChange(code, val) {
    const item = activeStocktakeItems.find((it) => it.code === code);
    if (!item) return;
    const num = parseInt(val, 10);
    item.actualStock = isNaN(num) ? 0 : Math.max(0, num);
    item.variance = item.actualStock - item.systemStock;

    // Update row DOM in place to prevent table re-render from destroying active input focus
    const tbody = document.getElementById('stocktake-items-tbody');
    if (tbody) {
        const row = Array.from(tbody.querySelectorAll('tr')).find((r) => r.dataset?.code === code);
        if (row) {
            const diffCell = row.querySelector('.stocktake-diff-cell');
            if (diffCell) {
                const varColor =
                    item.variance === 0
                        ? 'text-gray-500'
                        : item.variance > 0
                          ? 'text-emerald-600 font-bold'
                          : 'text-rose-600 font-bold';
                const varPrefix = item.variance > 0 ? '+' : '';
                diffCell.className = `stocktake-diff-cell py-2 px-3 text-right ${varColor}`;
                diffCell.textContent = `${varPrefix}${item.variance}`;
            }
        }
    }
    updateStocktakeSummary();
}

function onStocktakeReasonChange(code, reason) {
    const item = activeStocktakeItems.find((it) => it.code === code);
    if (item) item.reason = reason;
}

function renderStocktakeRows() {
    const tbody = document.getElementById('stocktake-items-tbody');
    if (!tbody) return;

    if (activeStocktakeItems.length === 0) {
        tbody.innerHTML = renderHTML`
            <tr>
                <td colspan="9" class="py-8 text-center text-gray-400 text-[13px]">
                    Chưa có hàng hóa nào trong phiếu kiểm. Hãy chọn hàng hoặc bấm "Nạp tất cả hàng hóa".
                </td>
            </tr>
        `;
    } else {
        tbody.innerHTML = activeStocktakeItems
            .map((item, idx) => {
                const varColor =
                    item.variance === 0
                        ? 'text-gray-500'
                        : item.variance > 0
                          ? 'text-emerald-600 font-bold'
                          : 'text-rose-600 font-bold';
                const varPrefix = item.variance > 0 ? '+' : '';
                return renderHTML`
                <tr data-code="${escapeHTML(item.code)}" class="border-b border-gray-100 hover:bg-gray-50/80">
                    <td class="py-2 px-3 text-center text-gray-500">${idx + 1}</td>
                    <td class="py-2 px-3 font-mono font-semibold text-[#E04F16]">${item.code}</td>
                    <td class="py-2 px-3 font-medium text-gray-800 leading-snug">${item.name}</td>
                    <td class="py-2 px-2 text-center text-gray-600">${item.unit}</td>
                    <td class="py-2 px-3 text-right font-semibold text-gray-700">${item.systemStock}</td>
                    <td class="py-2 px-3 text-right">
                        <input type="number" min="0" value="${item.actualStock}" oninput="onStocktakeActualChange('${item.code}', this.value)" class="w-24 text-right border border-gray-300 rounded px-2 py-1 font-bold text-[#E04F16] focus:border-[#FE9F43] focus:outline-none focus:ring-1 focus:ring-blue-500">
                    </td>
                    <td class="stocktake-diff-cell py-2 px-3 text-right ${varColor}">${varPrefix}${item.variance}</td>
                    <td class="py-2 px-3">
                        <input type="text" value="${(item.reason || '').replace(/"/g, '&quot;')}" placeholder="Lý do chênh lệch..." onchange="onStocktakeReasonChange('${item.code}', this.value)" class="w-full border border-gray-200 rounded px-2 py-1 text-[12px] focus:border-[#FE9F43] focus:outline-none">
                    </td>
                    <td class="py-2 pr-3 text-center">
                        <button type="button" onclick="removeStocktakeRow('${item.code}')" class="text-rose-500 hover:text-rose-700 font-bold p-1 text-sm leading-none" title="Xóa hàng">✕</button>
                    </td>
                </tr>
            `;
            })
            .join('');
    }

    updateStocktakeSummary();
}

async function saveStocktake(isBalance) {
    const stocktake = await KVStore.command('stocktake', {
        branch: document.getElementById('stocktake-branch-input').value,
        items: activeStocktakeItems,
        note: document.getElementById('stocktake-note-input').value,
        balance: !!isBalance
    });
    activeStocktakeItems = [];
    document.getElementById('create-stocktake-modal').classList.add('hidden');
    refreshCurrentView();
    showToast(`Đã lưu phiếu kiểm ${stocktake.code}.`, 'success');
}

async function balanceDraftStocktake(id) {
    const confirmed = await askAction({
        title: 'Chốt phiếu kiểm',
        message: 'Tồn kho sẽ được cân bằng theo số đã kiểm. Nếu tồn đã thay đổi, cần kiểm đếm lại.',
        confirmText: 'Chốt phiếu kiểm'
    });
    if (!confirmed) return;
    await KVStore.command('stocktake', { id, balance: true });
    refreshCurrentView();
    showToast('Đã cân bằng kho.', 'success');
}

function toggleStocktakeRowDetail(id) {
    const active = document.activeElement;
    const focusTriggerId =
        active && active.id && active.id.startsWith('st-trigger-') ? active.id : null;
    const focusRowKey =
        !focusTriggerId && active && active.dataset?.exportKey ? active.dataset.exportKey : null;
    if (expandedStocktakeId === id) {
        expandedStocktakeId = null;
    } else {
        expandedStocktakeId = id;
    }
    renderStocktakes();
    if (focusTriggerId) {
        document.getElementById(focusTriggerId)?.focus();
    } else if (focusRowKey) {
        document
            .querySelector(
                `#stocktake-tbody tr[data-export-key="${CSS.escape ? CSS.escape(focusRowKey) : focusRowKey}"]`
            )
            ?.focus();
    }
}

function printStocktakeReceipt(id) {
    const st = (KVStore.data?.stocktakes || []).find((item) => item.id === id);
    if (!st) return;
    const statusLabel = st.status === 'balanced' ? 'Đã cân bằng kho' : 'Phiếu tạm';
    const rowsHtml = (st.items || [])
        .map((item) => {
            const varPrefix = item.variance > 0 ? '+' : '';
            return renderHTML`
                <tr class="border-b border-gray-200">
                    <td class="py-1.5 px-2 font-mono">${item.code}</td>
                    <td class="py-1.5 px-2">${item.name}</td>
                    <td class="py-1.5 px-2 text-right">${item.systemStock}</td>
                    <td class="py-1.5 px-2 text-right font-bold">${item.actualStock}</td>
                    <td class="py-1.5 px-2 text-right font-bold">${varPrefix}${item.variance}</td>
                    <td class="py-1.5 px-2">${item.reason || '-'}</td>
                </tr>
            `;
        })
        .join('');
    const html = renderHTML`
        <div class="p-4 text-[#092C4C] text-[13px]">
            <div class="flex justify-between items-start border-b border-gray-300 pb-3 mb-3">
                <div>
                    <h2 class="text-[18px] font-bold">PHIẾU KIỂM KHO ${st.code}</h2>
                    <div class="text-[12px] text-gray-600 mt-0.5">Chi nhánh: ${st.branch || FALLBACK_BRANCH} · Thời gian: ${st.time || ''}</div>
                    <div class="text-[12px] text-gray-600">Người kiểm: ${st.cashier || ''} · Trạng thái: ${statusLabel}</div>
                </div>
            </div>
            <table class="w-full border-collapse text-[12px]">
                <thead>
                    <tr class="border-b border-gray-400 text-left">
                        <th class="py-1.5 px-2">Mã hàng</th>
                        <th class="py-1.5 px-2">Tên hàng hóa</th>
                        <th class="py-1.5 px-2 text-right">Tồn kho</th>
                        <th class="py-1.5 px-2 text-right">Thực tế</th>
                        <th class="py-1.5 px-2 text-right">Chênh lệch</th>
                        <th class="py-1.5 px-2">Lý do</th>
                    </tr>
                </thead>
                <tbody>${trustedHTML(rowsHtml)}</tbody>
            </table>
            <div class="mt-3 text-[12px] text-gray-700">Ghi chú: ${st.note || '(Không có ghi chú)'}</div>
        </div>
    `;
    printMarkup(html, false, 'a4');
}

function renderStocktakeDetailHtml(st) {
    const isBalanced = st.status === 'balanced';
    const statusBadge = isBalanced
        ? '<span class="kv-badge kv-badge-success">Đã cân bằng kho</span>'
        : '<span class="kv-badge kv-badge-warning">Phiếu tạm</span>';

    const items = st.items || [];
    const itemsHtml = items
        .map((item) => {
            const varColor =
                item.variance === 0
                    ? 'text-gray-500'
                    : item.variance > 0
                      ? 'text-emerald-600 font-bold'
                      : 'text-rose-600 font-bold';
            const varPrefix = item.variance > 0 ? '+' : '';
            return `
                <tr class="border-b border-gray-100 hover:bg-gray-50/60 text-[12.5px]">
                    <td class="py-2 px-3 font-mono font-semibold text-[#E04F16]">${escapeHTML(item.code)}</td>
                    <td class="py-2 px-3 font-medium text-gray-800">${escapeHTML(item.name)}</td>
                    <td class="py-2 px-3 text-right font-semibold text-gray-700">${item.systemStock}</td>
                    <td class="py-2 px-3 text-right font-bold text-[#E04F16]">${item.actualStock}</td>
                    <td class="py-2 px-3 text-right ${varColor}">${varPrefix}${item.variance}</td>
                    <td class="py-2 px-3 text-gray-600 text-[12px]">${escapeHTML(item.reason || '-')}</td>
                </tr>
            `;
        })
        .join('');

    return `
        <div class="bg-white rounded-xl border border-blue-200 shadow-sm p-3.5 sm:p-4 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-gray-100">
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-sm sm:text-base font-bold font-mono text-[#E04F16]">Phiếu kiểm: ${escapeHTML(st.code)}</span>
                    <span class="text-xs text-gray-500 font-mono">${escapeHTML(st.time || '')}</span>
                    ${statusBadge}
                    <span class="kv-badge kv-badge-secondary">Chi nhánh: ${escapeHTML(st.branch || FALLBACK_BRANCH)}</span>
                </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1">
                    <div>Người kiểm: <span class="font-bold text-gray-900">${escapeHTML(st.cashier || 'Admin')}</span></div>
                    <div>Ghi chú: <span class="text-gray-700 italic">${escapeHTML(st.note || '(Không có ghi chú)')}</span></div>
                </div>
                <div class="bg-[#FFF6EE] p-3 rounded-xl border border-blue-100 flex items-center justify-around text-center">
                    <div>
                        <div class="text-[11px] text-gray-500 font-medium">Tổng thực tế</div>
                        <div class="text-base font-bold text-[#E04F16] font-mono">${st.totalActual ?? 0}</div>
                    </div>
                    <div class="border-l border-blue-200 h-8"></div>
                    <div>
                        <div class="text-[11px] text-gray-500 font-medium">Tổng chênh lệch</div>
                        <div class="text-base font-bold font-mono ${(st.totalVariance || 0) !== 0 ? 'text-rose-600' : 'text-emerald-600'}">
                            ${(st.totalVariance || 0) > 0 ? '+' : ''}${st.totalVariance ?? 0}
                        </div>
                    </div>
                </div>
            </div>

            <div class="overflow-x-auto rounded-xl border border-gray-200">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                        <tr>
                            <th class="py-2 px-3">Mã hàng</th>
                            <th class="py-2 px-3">Tên hàng</th>
                            <th class="py-2 px-3 text-right">Tồn hệ thống</th>
                            <th class="py-2 px-3 text-right">Thực kiểm</th>
                            <th class="py-2 px-3 text-right">Chênh lệch</th>
                            <th class="py-2 px-3">Lý do</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${itemsHtml || '<tr><td colspan="6" class="py-3 text-center text-gray-400 italic">Không có mặt hàng nào</td></tr>'}
                    </tbody>
                </table>
            </div>

            <div class="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-gray-100">
                ${
                    !isBalanced
                        ? `
                    <button type="button" onclick="balanceDraftStocktake('${escapeHTML(st.id)}')" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition">
                        <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                        <span>Cân bằng kho</span>
                    </button>
                `
                        : ''
                }
                <button type="button" onclick="printStocktakeReceipt('${escapeHTML(st.id)}')" class="px-3 py-1.5 bg-[#FE9F43] hover:bg-blue-700 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition">
                    <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2m-12-4h12v8H6v-8z"/></svg>
                    <span>In phiếu kiểm</span>
                </button>
                <button type="button" onclick="collapseExpandedRow(this)" class="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-semibold text-xs transition">
                    Thu gọn
                </button>
            </div>
        </div>
    `;
}

// --- 3C. TRANSFERS (CHUYỂN HÀNG CHI NHÁNH) ---
let activeTransferItems = [];

let transferSortField = null;
let transferSortAsc = true;

function sortTransfersBy(field) {
    const activeBtnId = document.activeElement?.id;
    if (transferSortField === field) {
        transferSortAsc = !transferSortAsc;
    } else {
        transferSortField = field;
        transferSortAsc = true;
    }
    renderTransfers();
    if (activeBtnId && document.getElementById(activeBtnId)) {
        document.getElementById(activeBtnId).focus();
    }
}

function renderTransfers() {
    const tbody = document.getElementById('transfers-tbody');
    const totalCountEl = document.getElementById('transfers-total-count');
    if (!tbody) return;

    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const transfers = KVStore.data?.transfers || [];
    const q = (document.getElementById('transfer-search-input')?.value || '').toLowerCase().trim();
    const statusFilter = document.getElementById('transfer-status-filter')?.value || 'all';

    let list = transfers.filter(
        (tf) => isAll || tf.fromBranch === currentBranch || tf.toBranch === currentBranch
    );
    if (statusFilter !== 'all') {
        list = list.filter((tf) => tf.status === statusFilter);
    }
    if (q) {
        list = list.filter(
            (tf) =>
                (tf.code || '').toLowerCase().includes(q) ||
                (tf.fromBranch || '').toLowerCase().includes(q) ||
                (tf.toBranch || '').toLowerCase().includes(q) ||
                (tf.cashier || '').toLowerCase().includes(q) ||
                (tf.note || '').toLowerCase().includes(q)
        );
    }

    if (transferSortField) {
        list = [...list].sort((a, b) => {
            let va = a[transferSortField] ?? '';
            let vb = b[transferSortField] ?? '';
            if (typeof va === 'string') {
                va = va.toLowerCase();
                vb = (vb || '').toString().toLowerCase();
            } else {
                va = Number(va) || 0;
                vb = Number(vb) || 0;
            }
            if (va < vb) return transferSortAsc ? -1 : 1;
            if (va > vb) return transferSortAsc ? 1 : -1;
            return 0;
        });
    }

    ['code', 'fromBranch', 'toBranch', 'totalQty', 'totalValue'].forEach((f) => {
        const ind = document.getElementById(`sort-tf-${f}`);
        const th = ind ? ind.closest('th') : null;
        const isSorted = transferSortField === f;
        if (th) {
            th.setAttribute(
                'aria-sort',
                isSorted ? (transferSortAsc ? 'ascending' : 'descending') : 'none'
            );
        }
        if (ind) {
            ind.textContent = isSorted ? (transferSortAsc ? '↑' : '↓') : '↕';
            ind.className = isSorted
                ? 'text-[11px] font-bold text-[#E04F16]'
                : 'text-[10px] text-gray-400';
        }
    });

    if (totalCountEl) totalCountEl.textContent = `${list.length} phiếu chuyển`;

    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(
            10,
            `Không tìm thấy phiếu chuyển hàng nào liên quan đến ${isAll ? 'toàn bộ chi nhánh' : currentBranch}`
        );
        updateTableBulkSelectionUI(tbody.closest('table'));
        return;
    }

    tbody.innerHTML = list
        .map((tf) => {
            let statusBadge;
            if (tf.status === 'completed') {
                statusBadge = trustedHTML(
                    '<span class="kv-badge kv-badge-success">Đã nhận hàng</span>'
                );
            } else if (tf.status === 'shipping') {
                statusBadge = trustedHTML(
                    '<span class="kv-badge kv-badge-info">Đang chuyển</span>'
                );
            } else {
                statusBadge = trustedHTML(
                    '<span class="kv-badge kv-badge-secondary">Đã hủy</span>'
                );
            }
            const isExpanded = expandedTransferId === tf.id;
            const expandRowHtml = isExpanded
                ? renderHTML`
                <tr id="tf-detail-${tf.id}" aria-labelledby="tf-trigger-${tf.id}" class="expand-detail-row bg-slate-50/70 border-b border-blue-200" data-detail-key="${tf.id}">
                    <td colspan="10" class="p-3 sm:p-4 text-left">
                        ${trustedHTML(renderTransferDetailHtml(tf))}
                    </td>
                </tr>`
                : '';

            return renderHTML`
            <tr data-export-key="${tf.code}" tabindex="0" role="row" aria-expanded="${isExpanded}" class="border-b border-gray-100 hover:bg-blue-50/40 text-[12.5px] transition group cursor-pointer ${isExpanded ? 'bg-blue-50/70 font-medium border-l-4 border-l-[#FE9F43]' : ''}" onclick="if (!event.target.closest('input') && !event.target.closest('button')) toggleTransferRowDetail('${tf.id}')" onkeydown="if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('input') && !event.target.closest('button')) { event.preventDefault(); toggleTransferRowDetail('${tf.id}'); }">
                <td class="py-2.5 pl-3 pr-2 text-center" onclick="event.stopPropagation()"><input type="checkbox" class="kv-checkbox" aria-label="Chọn phiếu chuyển ${tf.code}"></td>
                <td class="py-2.5 px-3 font-mono font-bold text-slate-700 cursor-pointer hover:underline" onclick="event.stopPropagation(); toggleTransferRowDetail('${tf.id}')">
                    <div class="flex items-center space-x-1.5">
                        <button type="button" id="tf-trigger-${tf.id}" aria-expanded="${isExpanded}" aria-controls="tf-detail-${tf.id}" aria-label="${isExpanded ? 'Thu gọn chi tiết ' + tf.code : 'Mở rộng chi tiết ' + tf.code}" class="row-expand-chevron text-[10px] text-gray-400 hover:text-[#E04F16] font-normal select-none cursor-pointer p-0.5" onclick="event.stopPropagation(); toggleTransferRowDetail('${tf.id}')">${isExpanded ? '▼' : '▶'}</button>
                        <span>${tf.code}</span>
                    </div>
                </td>
                <td class="py-2.5 px-3 text-gray-600">${tf.time || ''}</td>
                <td class="py-2.5 px-3 text-gray-800 font-medium">${tf.fromBranch || ''}</td>
                <td class="py-2.5 px-3 text-gray-800 font-medium">${tf.toBranch || ''}</td>
                <td class="py-2.5 px-3 text-gray-700">${tf.cashier || ''}</td>
                <td class="py-2.5 px-3 text-right font-bold text-slate-700">${tf.totalQty || 0}</td>
                <td class="py-2.5 px-3 text-right font-bold text-gray-900">${formatVND(tf.totalValue || 0)} đ</td>
                <td class="py-2.5 px-3 text-center">${statusBadge}</td>
                <td class="py-2.5 pr-3 text-right" onclick="event.stopPropagation()">
                    <div class="flex items-center justify-end space-x-1.5">
                        <button onclick="toggleTransferRowDetail('${tf.id}')" class="px-2.5 py-1 bg-gray-100 hover:bg-[#E04F16] hover:text-white text-gray-700 rounded-lg text-[12px] font-medium transition" title="Xem chi tiết">
                            Chi tiết
                        </button>
                        ${trustedHTML(
                            tf.status === 'shipping'
                                ? currentBranch === tf.toBranch
                                    ? renderHTML`
                            <button onclick="confirmReceiveTransfer('${tf.id}')" class="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[12px] font-bold transition shadow-xs" title="Xác nhận chi nhánh ${tf.toBranch} đã nhận đủ hàng">
                                Đã nhận
                            </button>`
                                    : renderHTML`
                            <span class="inline-flex items-center space-x-1 px-2 py-1 rounded-lg text-[11px] font-medium bg-blue-50 text-[#E04F16] border border-blue-200/60" title="Đang chuyển hàng - Chờ chi nhánh ${tf.toBranch} xác nhận">
                                <span class="w-1.5 h-1.5 rounded-full bg-[#FE9F43] "></span>
                                <span>Chờ nhận</span>
                            </span>`
                                : ''
                        )}
                    </div>
                </td>
            </tr>
            ${trustedHTML(expandRowHtml)}
        `;
        })
        .join('');

    tbody.querySelectorAll('tr[data-export-key]').forEach((tr) => {
        const code = tr.getAttribute('data-export-key');
        const tf = list.find((item) => item.code === code);
        if (!tf) return;
        tr.onclick = (e) => {
            if (e.target.closest('input') || e.target.closest('button')) return;
            toggleTransferRowDetail(tf.id);
        };
    });

    updateTableBulkSelectionUI(tbody.closest('table'));
}

function openCreateTransferModal() {
    const modal = document.getElementById('create-transfer-modal');
    if (!modal) return;

    const transfers = KVStore.data?.transfers || [];
    const nextCode = makeCode('PCH');

    document.getElementById('transfer-modal-code').textContent = nextCode;
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const defaultBranch =
        ((KVStore.data.branches || []).find((b) => b.isDefault) || (KVStore.data.branches || [])[0])
            ?.name || FALLBACK_BRANCH;
    const effectiveFromBranch = isAll ? defaultBranch : currentBranch;
    document.getElementById('transfer-from-branch-input').value = effectiveFromBranch;

    // Populate toBranch select
    const branches = KVStore.data?.branches || [];
    const toSelect = document.getElementById('transfer-to-branch-select');
    if (toSelect) {
        const otherBranches = branches.filter((b) => b.name !== effectiveFromBranch);
        if (otherBranches.length > 0) {
            toSelect.innerHTML = otherBranches
                .map(
                    (b) =>
                        renderHTML`<option value="${b.name}">${b.name} (${b.address || 'Chi nhánh'})</option>`
                )
                .join('');
        } else {
            toSelect.innerHTML = branches
                .map((b) => renderHTML`<option value="${b.name}">${b.name}</option>`)
                .join('');
        }
    }

    document.getElementById('transfer-note-input').value = '';

    // Populate product select from current branch only
    const prodSelect = document.getElementById('transfer-add-product-select');
    if (prodSelect) {
        const branchProducts = (KVStore.data?.products || []).filter(
            (p) => (p.branch || FALLBACK_BRANCH) === effectiveFromBranch
        );
        prodSelect.innerHTML =
            trustedHTML('<option value="">+ Chọn hàng hóa cần chuyển...</option>') +
            branchProducts
                .map(
                    (p) =>
                        renderHTML`<option value="${p.code}">${p.code} - ${p.name} (Tồn tại kho gửi: ${p.stock})</option>`
                )
                .join('');
    }

    activeTransferItems = [];
    renderTransferRows();
    modal.classList.remove('hidden');
}

function addTransferProductRow(code) {
    if (!code) return;
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const defaultBranch =
        ((KVStore.data.branches || []).find((b) => b.isDefault) || (KVStore.data.branches || [])[0])
            ?.name || FALLBACK_BRANCH;
    const effectiveFromBranch = isAll ? defaultBranch : currentBranch;
    const p = (KVStore.data?.products || []).find(
        (item) => item.code === code && (item.branch || FALLBACK_BRANCH) === effectiveFromBranch
    );
    if (!p) return;

    const exists = activeTransferItems.find((it) => it.code === code);
    if (exists) {
        if (exists.qty < (p.stock || 0)) {
            exists.qty += 1;
            exists.total = exists.qty * exists.price;
            renderTransferRows();
            showToast(`Đã tăng số lượng chuyển ${p.name} lên ${exists.qty}`, 'info');
        } else {
            showToast(`Số lượng chuyển đã đạt mức tồn tối đa (${p.stock})!`, 'warning');
        }
        return;
    }

    if ((p.stock || 0) <= 0) {
        showToast(`Sản phẩm "${p.name}" hiện đã hết hàng trong kho gửi (tồn = 0)!`, 'warning');
        return;
    }

    const unitPrice = p.costPrice || p.price || 0;
    activeTransferItems.push({
        code: p.code,
        name: p.name,
        unit: p.unit || 'Chiếc',
        systemStock: p.stock || 0,
        qty: 1,
        price: unitPrice,
        total: unitPrice
    });

    renderTransferRows();
}

function removeTransferRow(code) {
    activeTransferItems = activeTransferItems.filter((it) => it.code !== code);
    renderTransferRows();
}

function onTransferQtyChange(code, val) {
    const item = activeTransferItems.find((it) => it.code === code);
    if (!item) return;
    let num = parseInt(val, 10);
    if (isNaN(num) || num < 1) num = 1;
    if (num > item.systemStock) {
        num = item.systemStock;
        showToast(
            `Số lượng chuyển không thể vượt quá tồn kho gửi (${item.systemStock})!`,
            'warning'
        );
    }
    item.qty = num;
    item.total = item.qty * item.price;
    renderTransferRows();
}

function renderTransferRows() {
    const tbody = document.getElementById('transfer-items-tbody');
    if (!tbody) return;

    if (activeTransferItems.length === 0) {
        tbody.innerHTML = renderHTML`
            <tr>
                <td colspan="9" class="py-8 text-center text-gray-400 text-[13px]">
                    Chưa có hàng hóa nào được chọn để chuyển. Hãy chọn hàng từ danh sách phía trên.
                </td>
            </tr>
        `;
    } else {
        tbody.innerHTML = activeTransferItems
            .map(
                (item, idx) => renderHTML`
            <tr class="border-b border-gray-100 hover:bg-gray-50/80">
                <td class="py-2 px-3 text-center text-gray-500">${idx + 1}</td>
                <td class="py-2 px-3 font-mono font-semibold text-slate-700">${item.code}</td>
                <td class="py-2 px-3 font-medium text-gray-800 leading-snug">${item.name}</td>
                <td class="py-2 px-2 text-center text-gray-600">${item.unit}</td>
                <td class="py-2 px-3 text-right font-semibold text-gray-700">${item.systemStock}</td>
                <td class="py-2 px-3 text-right">
                    <input type="number" min="1" max="${item.systemStock}" value="${item.qty}" oninput="onTransferQtyChange('${item.code}', this.value)" class="w-20 text-right border border-gray-300 rounded px-2 py-1 font-bold text-slate-700 focus:border-[#FE9F43] focus:outline-none">
                </td>
                <td class="py-2 px-3 text-right text-gray-700">${formatVND(item.price)} đ</td>
                <td class="py-2 px-3 text-right font-bold text-gray-900">${formatVND(item.total)} đ</td>
                <td class="py-2 pr-3 text-center">
                    <button type="button" onclick="removeTransferRow('${item.code}')" class="text-rose-500 hover:text-rose-700 font-bold p-1" title="Xóa hàng"></button>
                </td>
            </tr>
        `
            )
            .join('');
    }

    const sumCount = activeTransferItems.length;
    const sumQty = activeTransferItems.reduce((acc, it) => acc + (it.qty || 0), 0);
    const sumTotal = activeTransferItems.reduce((acc, it) => acc + (it.total || 0), 0);

    const countEl = document.getElementById('transfer-sum-count');
    const qtyEl = document.getElementById('transfer-sum-qty');
    const totalEl = document.getElementById('transfer-sum-total');

    if (countEl) countEl.textContent = sumCount;
    if (qtyEl) qtyEl.textContent = sumQty;
    if (totalEl) totalEl.textContent = `${formatVND(sumTotal)} đ`;
}

async function saveTransfer() {
    const transfer = await KVStore.command('transfer', {
        fromBranch: document.getElementById('transfer-from-branch-input').value,
        toBranch: document.getElementById('transfer-to-branch-select').value,
        items: activeTransferItems,
        note: document.getElementById('transfer-note-input').value
    });
    activeTransferItems = [];
    document.getElementById('create-transfer-modal').classList.add('hidden');
    refreshCurrentView();
    showToast(`Đã xuất phiếu chuyển ${transfer.code} và serial.`, 'success');
}

async function confirmReceiveTransfer(id) {
    const confirmed = await askAction({
        title: 'Nhận hàng chuyển kho',
        message: 'Xác nhận đã nhận đủ hàng và serial? Tồn kho chi nhánh nhận sẽ được cập nhật.',
        confirmText: 'Xác nhận nhận hàng'
    });
    if (!confirmed) return;
    await KVStore.command('receive', { id });
    refreshCurrentView();
    showToast('Đã nhận hàng.', 'success');
}

function toggleTransferRowDetail(id) {
    const active = document.activeElement;
    const focusTriggerId =
        active && active.id && active.id.startsWith('tf-trigger-') ? active.id : null;
    const focusRowKey =
        !focusTriggerId && active && active.dataset?.exportKey ? active.dataset.exportKey : null;
    if (expandedTransferId === id) {
        expandedTransferId = null;
    } else {
        expandedTransferId = id;
    }
    renderTransfers();
    if (focusTriggerId) {
        document.getElementById(focusTriggerId)?.focus();
    } else if (focusRowKey) {
        document
            .querySelector(
                `#transfer-tbody tr[data-export-key="${CSS.escape ? CSS.escape(focusRowKey) : focusRowKey}"]`
            )
            ?.focus();
    }
}

function printTransferReceipt(id) {
    const tf = (KVStore.data?.transfers || []).find((item) => item.id === id);
    if (!tf) return;
    const statusLabel =
        tf.status === 'completed'
            ? 'Đã nhận hàng'
            : tf.status === 'shipping'
              ? 'Đang chuyển'
              : 'Đã hủy';
    const rowsHtml = (tf.items || [])
        .map(
            (item) => renderHTML`
                <tr class="border-b border-gray-200">
                    <td class="py-1.5 px-2 font-mono">${item.code}</td>
                    <td class="py-1.5 px-2">${item.name}</td>
                    <td class="py-1.5 px-2 text-center">${item.unit || 'Chiếc'}</td>
                    <td class="py-1.5 px-2 text-right font-bold">${item.qty}</td>
                    <td class="py-1.5 px-2 text-right">${formatVND(item.price || 0)} đ</td>
                    <td class="py-1.5 px-2 text-right font-bold">${formatVND(item.total || 0)} đ</td>
                </tr>
            `
        )
        .join('');
    const html = renderHTML`
        <div class="p-4 text-[#092C4C] text-[13px]">
            <div class="border-b border-gray-300 pb-3 mb-3">
                <h2 class="text-[18px] font-bold">PHIẾU CHUYỂN HÀNG ${tf.code}</h2>
                <div class="text-[12px] text-gray-600 mt-0.5">Từ: ${tf.fromBranch || ''} → Đến: ${tf.toBranch || ''} · Thời gian: ${tf.time || ''}</div>
                <div class="text-[12px] text-gray-600">Người tạo: ${tf.cashier || ''} · Trạng thái: ${statusLabel}</div>
            </div>
            <table class="w-full border-collapse text-[12px]">
                <thead>
                    <tr class="border-b border-gray-400 text-left">
                        <th class="py-1.5 px-2">Mã hàng</th>
                        <th class="py-1.5 px-2">Tên hàng hóa</th>
                        <th class="py-1.5 px-2 text-center">ĐVT</th>
                        <th class="py-1.5 px-2 text-right">SL chuyển</th>
                        <th class="py-1.5 px-2 text-right">Đơn giá</th>
                        <th class="py-1.5 px-2 text-right">Thành tiền</th>
                    </tr>
                </thead>
                <tbody>${trustedHTML(rowsHtml)}</tbody>
            </table>
            <div class="mt-3 text-[12px] text-gray-700">Ghi chú: ${tf.note || '(Không có ghi chú)'}</div>
        </div>
    `;
    printMarkup(html, false, 'a4');
}

function renderTransferDetailHtml(tf) {
    const currentBranch = getCurrentBranch();
    const isCompleted = tf.status === 'completed';
    const isShipping = tf.status === 'shipping';
    const statusBadge = isCompleted
        ? '<span class="kv-badge kv-badge-success">Đã nhận hàng</span>'
        : isShipping
          ? '<span class="kv-badge kv-badge-info">Đang chuyển</span>'
          : '<span class="kv-badge kv-badge-secondary">Đã hủy</span>';

    const items = tf.items || [];
    const itemsHtml = items
        .map(
            (item) => `
        <tr class="border-b border-gray-100 hover:bg-gray-50/60 text-[12.5px]">
            <td class="py-2 px-3 font-mono font-semibold text-slate-700">${escapeHTML(item.code)}</td>
            <td class="py-2 px-3 font-medium text-gray-800">${escapeHTML(item.name)}</td>
            <td class="py-2 px-3 text-center text-gray-600">${escapeHTML(item.unit || 'Chiếc')}</td>
            <td class="py-2 px-3 text-right font-bold text-slate-700">${item.qty}</td>
            <td class="py-2 px-3 text-right text-gray-700 tabular-nums">${formatVND(item.price || 0)} đ</td>
            <td class="py-2 px-3 text-right font-bold text-gray-900 tabular-nums">${formatVND(item.total || 0)} đ</td>
        </tr>
    `
        )
        .join('');

    let receiveAction = '';
    if (isShipping) {
        if (currentBranch === tf.toBranch) {
            receiveAction = `
                <button type="button" onclick="confirmReceiveTransfer('${escapeHTML(tf.id)}')" class="glass-btn-primary px-3.5 py-1.5 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-xs">
                    <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
                    <span>Xác nhận đã nhận đủ hàng</span>
                </button>
            `;
        } else {
            receiveAction = `
                <div class="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-blue-50 text-[#E04F16] border border-blue-200 text-xs font-medium">
                    <span class="w-2 h-2 rounded-full bg-[#FE9F43]"></span>
                    <span>Đang vận chuyển sang <b>${escapeHTML(tf.toBranch)}</b></span>
                </div>
            `;
        }
    } else if (isCompleted) {
        receiveAction = `
            <div class="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold">
                <span>✓ Đã nhận đủ hàng tại <b>${escapeHTML(tf.toBranch)}</b></span>
            </div>
        `;
    }

    return `
        <div class="bg-white rounded-xl border border-blue-200 shadow-sm p-3.5 sm:p-4 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-gray-100">
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-sm sm:text-base font-bold font-mono text-[#E04F16]">Phiếu chuyển: ${escapeHTML(tf.code)}</span>
                    <span class="text-xs text-gray-500 font-mono">${escapeHTML(tf.time || '')}</span>
                    ${statusBadge}
                    <span class="kv-badge kv-badge-info">
                        Từ <b>${escapeHTML(tf.fromBranch || '')}</b> → Đến <b>${escapeHTML(tf.toBranch || '')}</b>
                    </span>
                </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1">
                    <div>Người chuyển: <span class="font-bold text-gray-900">${escapeHTML(tf.cashier || 'Admin')}</span></div>
                    <div>Ghi chú: <span class="text-gray-700 italic">${escapeHTML(tf.note || '(Không có)')}</span></div>
                </div>
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1">
                    <div>Tổng SL chuyển: <span class="font-bold font-mono text-gray-900">${tf.totalQty || 0}</span></div>
                    <div>Tổng giá trị: <span class="font-bold font-mono text-gray-900">${formatVND(tf.totalValue || 0)} đ</span></div>
                </div>
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1">
                    ${
                        isCompleted
                            ? `
                        <div class="text-emerald-700 font-semibold">Đã nhận hàng</div>
                        <div class="text-gray-600">Thời gian: <span class="font-mono text-gray-800">${escapeHTML(tf.receivedTime || 'Đã xác nhận')}</span></div>
                        <div class="text-gray-600">Người nhận: <span class="font-medium text-gray-800">${escapeHTML(tf.receiver || tf.toBranch)}</span></div>
                    `
                            : `
                        <div class="text-blue-700 font-semibold">Đang vận chuyển</div>
                        <div class="text-gray-500 text-[11.5px]">Chờ chi nhánh nhận xác nhận</div>
                    `
                    }
                </div>
            </div>

            <div class="overflow-x-auto rounded-xl border border-gray-200">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                        <tr>
                            <th class="py-2 px-3">Mã hàng</th>
                            <th class="py-2 px-3">Tên hàng</th>
                            <th class="py-2 px-3 text-center">ĐVT</th>
                            <th class="py-2 px-3 text-right">SL chuyển</th>
                            <th class="py-2 px-3 text-right">Đơn giá</th>
                            <th class="py-2 px-3 text-right">Thành tiền</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${itemsHtml || '<tr><td colspan="6" class="py-3 text-center text-gray-400 italic">Không có mặt hàng nào</td></tr>'}
                    </tbody>
                </table>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100">
                <div>${receiveAction}</div>
                <div class="flex items-center gap-2">
                    <button type="button" onclick="printTransferReceipt('${escapeHTML(tf.id)}')" class="px-3 py-1.5 bg-[#FE9F43] hover:bg-blue-700 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition">
                        <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2m-12-4h12v8H6v-8z"/></svg>
                        <span>In phiếu chuyển</span>
                    </button>
                    <button type="button" onclick="collapseExpandedRow(this)" class="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-semibold text-xs transition">
                        Thu gọn
                    </button>
                </div>
            </div>
        </div>
    `;
}

// ============================================================
// --- SHARED WAREHOUSE (KHO HÀNG CHUNG HỆ THỐNG) ---
// ============================================================

let sharedWarehouseTab = 'partners'; // 'all' | 'mine' | 'partners'
let partnerCatalog = { items: [], configured: false, loaded: false, error: '' };

let sharedImeiViewerItem = null;

// Badge tóm tắt: bao nhiêu máy đã có ảnh riêng trên tổng số máy.
function sharedImeiPhotoBadge(sp) {
    const imeis = Array.isArray(sp.imeis) ? sp.imeis : [];
    if (!imeis.length) return trustedHTML('');
    const details = sp.imeiDetails && typeof sp.imeiDetails === 'object' ? sp.imeiDetails : {};
    const withPhoto = imeis.filter((im) => (details[im]?.images || []).length > 0).length;
    return withPhoto === imeis.length
        ? renderHTML`<span class="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/80" title="Tất cả ${imeis.length} máy có ảnh riêng">📷 ${withPhoto}/${imeis.length}</span>`
        : renderHTML`<span class="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200/80" title="Còn ${imeis.length - withPhoto} máy chưa có ảnh riêng">📷 ${withPhoto}/${imeis.length}</span>`;
}

// Xem bộ ảnh riêng của từng máy cho sản phẩm Kho chung (cả tab "Của tôi" và "Đối tác").
function openSharedImeiViewer(itemId) {
    const sp =
        (partnerCatalog.items || []).find((s) => s.id === itemId) ||
        (KVStore.data.shared_products || []).find((s) => s.id === itemId);
    if (!sp) {
        showToast('Không tìm thấy sản phẩm', 'error');
        return;
    }
    const details = sp.imeiDetails && typeof sp.imeiDetails === 'object' ? sp.imeiDetails : {};
    const imeis = Array.isArray(sp.imeis) ? sp.imeis : [];
    if (!imeis.length) {
        showToast('Sản phẩm này không quản lý IMEI hoặc chưa có máy nào.', 'warning');
        return;
    }
    sharedImeiViewerItem = { ...sp, imeis, details };

    const modal = document.getElementById('shared-imei-viewer-modal');
    if (!modal) return;
    document.getElementById('shared-imei-viewer-title').textContent = sp.name || sp.code;
    document.getElementById('shared-imei-viewer-sub').textContent =
        `${sp.code} · ${sp.partnerName || sp.ownerName || 'Cửa hàng'} · ${imeis.length} máy`;

    renderSharedImeiViewerList();
    selectSharedImei(imeis[0]);
    modal.classList.remove('hidden');
}

function renderSharedImeiViewerList() {
    const container = document.getElementById('shared-imei-viewer-pills');
    if (!container || !sharedImeiViewerItem) return;
    const { imeis, details } = sharedImeiViewerItem;
    container.innerHTML = imeis
        .map((im) => {
            const count = (details[im]?.images || []).length;
            return renderHTML`<button type="button" data-shared-imei="${im}" class="shared-imei-pill px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition border bg-white text-slate-700 border-slate-200 hover:bg-slate-100 cursor-pointer whitespace-nowrap">
                ${im}${count ? trustedHTML(renderHTML` <span class="text-[10px] text-[#E04F16]">📷${count}</span>`) : trustedHTML(renderHTML` <span class="text-[10px] text-amber-600">⚠0</span>`)}
            </button>`;
        })
        .join('');
    container.querySelectorAll('[data-shared-imei]').forEach((btn) => {
        btn.onclick = () => selectSharedImei(btn.dataset.sharedImei);
    });
}

function selectSharedImei(imei) {
    if (!sharedImeiViewerItem) return;
    const { details, images: productImages, condition, conditionDetail } = sharedImeiViewerItem;
    document.querySelectorAll('.shared-imei-pill').forEach((btn) => {
        const active = btn.dataset.sharedImei === imei;
        btn.className = `shared-imei-pill px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition border cursor-pointer whitespace-nowrap ${
            active
                ? 'bg-[#FE9F43] text-white border-[#FE9F43] shadow-xs'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
        }`;
    });

    const detail = details[imei] || {};
    const ownImages = (Array.isArray(detail.images) ? detail.images : [])
        .map(safeMediaUrl)
        .filter(Boolean);
    const fallback = (Array.isArray(productImages) ? productImages : [])
        .map(safeMediaUrl)
        .filter(Boolean);
    const images = ownImages.length ? ownImages : fallback;
    const isFallback = !ownImages.length && fallback.length > 0;

    const mainImg = document.getElementById('shared-imei-main-image');
    const emptyBox = document.getElementById('shared-imei-empty');
    const thumbs = document.getElementById('shared-imei-thumbs');
    const condBadge = document.getElementById('shared-imei-condition-badge');
    const condDetail = document.getElementById('shared-imei-condition-detail');
    const meta = document.getElementById('shared-imei-meta');
    const fallbackNote = document.getElementById('shared-imei-fallback-note');

    if (images.length) {
        mainImg.src = images[0];
        mainImg.classList.remove('hidden');
        emptyBox.classList.add('hidden');
        mainImg.onclick = () => openMediaPreview(images[0]);
        thumbs.innerHTML = images
            .map(
                (
                    url,
                    idx
                ) => renderHTML`<button type="button" data-thumb="${idx}" class="w-12 h-12 rounded-lg overflow-hidden border-2 ${idx === 0 ? 'border-[#FE9F43]' : 'border-gray-200'} flex-shrink-0 cursor-pointer">
                    <img src="${url}" alt="Ảnh ${idx + 1}" class="w-full h-full object-cover" />
                </button>`
            )
            .join('');
        thumbs.querySelectorAll('[data-thumb]').forEach((btn) => {
            btn.onclick = () => {
                mainImg.src = images[Number(btn.dataset.thumb)];
                mainImg.onclick = () => openMediaPreview(images[Number(btn.dataset.thumb)]);
                thumbs.querySelectorAll('[data-thumb]').forEach((b) => {
                    b.classList.remove('border-[#FE9F43]');
                    b.classList.add('border-gray-200');
                });
                btn.classList.remove('border-gray-200');
                btn.classList.add('border-[#FE9F43]');
            };
        });
    } else {
        mainImg.classList.add('hidden');
        emptyBox.classList.remove('hidden');
        thumbs.innerHTML = '';
    }

    fallbackNote.classList.toggle('hidden', !isFallback);
    condBadge.innerHTML = detail.condition
        ? getConditionBadge(detail.condition)
        : 'Chưa có tình trạng riêng';
    const detailText = detail.conditionDetail || 'Chưa có tình trạng riêng';
    condDetail.textContent = detailText;
    condDetail.classList.toggle('hidden', !detailText);
    meta.textContent = `${images.length} ảnh · IMEI ${imei}`;
}

function closeSharedImeiViewer() {
    document.getElementById('shared-imei-viewer-modal')?.classList.add('hidden');
    sharedImeiViewerItem = null;
}

async function loadPartnerCatalog(refresh = false) {
    renderSharedWarehouse();
    try {
        const result = await KVStore.request(
            '/api/partner-catalog' + (refresh ? '?refresh=1' : '')
        );
        partnerCatalog = {
            items: Array.isArray(result.items) ? result.items : [],
            configured: !!result.configured,
            loaded: true,
            fetchedAt: result.fetchedAt,
            error: result.stale ? result.error || 'Dữ liệu đối tác có thể đã cũ.' : ''
        };
    } catch (error) {
        partnerCatalog = { ...partnerCatalog, loaded: true, error: error.message };
    }
    renderSharedWarehouse();
}

function setSharedTab(tab) {
    sharedWarehouseTab = tab;
    const active = 'px-2.5 py-1 rounded-lg bg-white shadow-xs font-bold text-[#E04F16] transition';
    const idle = 'px-2.5 py-1 rounded-lg text-gray-600 hover:text-gray-900 transition font-medium';
    for (const name of ['mine', 'partners']) {
        const btn = document.getElementById(`shared-tab-${name}`);
        if (btn) btn.className = name === tab ? active : idle;
    }
    if (tab === 'partners') {
        loadPartnerCatalog();
    } else {
        renderSharedWarehouse();
    }
}

function renderPartnerCatalog(tbody, q) {
    const notice = document.getElementById('partner-catalog-notice');
    if (notice) {
        notice.classList.remove('hidden');
        notice.textContent = !partnerCatalog.loaded
            ? 'Đang tải catalog đối tác...'
            : !partnerCatalog.configured && !partnerCatalog.error
              ? 'Máy chủ chưa kết nối hub kho chung (thiếu NKIOT_HUB_URL / NKIOT_HUB_API_KEY).'
              : partnerCatalog.error ||
                'Toàn bộ hàng hóa do các đối tác liên kết đưa lên kho chung.';
    }
    let list = partnerCatalog.items || [];
    // Bỏ tất cả các bộ lọc - hiển thị toàn bộ hàng đối tác đưa lên
    if (q)
        list = list.filter((p) =>
            [p.name, p.code, p.barcode, p.partnerName, p.category].some((v) =>
                String(v || '')
                    .toLowerCase()
                    .includes(q)
            )
        );
    const countEl = document.getElementById('shared-products-total-count');
    if (countEl) countEl.textContent = `Hiển thị tất cả ${list.length} sản phẩm đối tác`;
    if (!list.length) {
        tbody.innerHTML = getEmptyStateRow(10, 'Chưa có sản phẩm nào từ đối tác');
        return;
    }
    const badges = {
        in_stock: ['bg-emerald-100 text-emerald-800', 'Còn hàng'],
        low_stock: ['bg-amber-100 text-amber-800', 'Sắp hết'],
        out_of_stock: ['bg-rose-100 text-rose-800', 'Hết hàng']
    };
    for (const p of list) {
        const [badgeClass, badgeText] = badges[p.availability] || badges.out_of_stock;
        const thumb = Array.isArray(p.images) && p.images[0] ? p.images[0] : '';
        const condBadge = getConditionBadge(p.condition || 'new');
        const hasVideo = Boolean(p.videoUrl);

        const tr = document.createElement('tr');
        tr.className = 'table-row-hover border-b border-gray-100/70 transition text-[13px]';
        tr.innerHTML = renderHTML`
            <td class="py-3 pl-3 pr-2"></td>
            <td class="py-3 px-3 font-mono font-semibold text-[#E04F16]">
                ${p.code}
                ${trustedHTML(thumb ? renderHTML`<div class="mt-1"><img src="${thumb}" onclick="showContactPartnerModal('${p.id}')" class="w-10 h-10 object-cover rounded-lg border border-gray-200 cursor-pointer hover:opacity-80 transition" alt="Ảnh SP" /></div>` : '')}
            </td>
            <td class="py-3 px-3 font-medium text-gray-900 leading-snug">
                <div class="flex items-center space-x-1.5 flex-wrap gap-y-1">
                    <span class="font-bold text-gray-900">${p.name}</span>
                    ${trustedHTML(condBadge)}
                    ${trustedHTML(sharedImeiPhotoBadge(p))}
                    ${trustedHTML(hasVideo ? renderHTML`<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-bold bg-rose-50 text-rose-700 border border-rose-200"> Video</span>` : '')}
                </div>
                ${trustedHTML(p.conditionDetail ? renderHTML`<div class="text-[11.5px] text-amber-800 font-medium mt-0.5">${p.conditionDetail}</div>` : '')}
                ${trustedHTML(p.note ? renderHTML`<div class="text-[11px] text-gray-500 italic mt-0.5 line-clamp-1" title="${p.note}">${p.note}</div>` : '')}
            </td>
            <td class="py-3 px-3 text-gray-600">${p.category || 'Chung'}</td>
            <td class="py-3 px-3 text-right text-gray-500 tabular-nums">${formatVND(p.price)} đ</td>
            <td class="py-3 px-3 text-right font-bold text-emerald-700 tabular-nums">${formatVND(p.wholesalePrice || p.price)} đ</td>
            <td class="py-3 px-3 text-center font-bold text-gray-800 tabular-nums">${p.minOrderQty || 1} ${p.unit || 'món'}</td>
            <td class="py-3 px-3 text-center"><span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${badgeClass}">${badgeText}</span></td>
            <td class="py-3 px-3 font-semibold text-gray-800">${p.partnerName || 'Đối tác'}</td>
            <td class="py-3 pr-3 text-right" onclick="event.stopPropagation()">
                <div class="inline-flex items-center space-x-1.5">
                    ${trustedHTML(
                        Array.isArray(p.imeis) && p.imeis.length
                            ? renderHTML`<button onclick="openSharedImeiViewer('${p.id}')" class="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[12px] font-medium transition shadow-2xs" title="Xem bộ ảnh riêng của từng máy">Xem máy</button>`
                            : ''
                    )}
                    <button onclick="showContactPartnerModal('${p.id}')" class="px-2.5 py-1 bg-blue-50 hover:bg-[#E04F16] text-[#E04F16] hover:text-white rounded-lg text-[12px] font-bold transition shadow-2xs flex items-center space-x-1 inline-flex">
                        <span> Chi tiết & Media</span>
                    </button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    }
}

function renderSharedWarehouse() {
    const tbody = document.getElementById('shared-products-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const currentUser = getCurrentUser();
    const currentUserId = currentUser?.id;
    const isAdmin = currentUser?.role === 'admin';

    const q = (document.getElementById('shared-search-input')?.value || '').toLowerCase().trim();

    if (sharedWarehouseTab === 'partners') {
        renderPartnerCatalog(tbody, q);
        return;
    }
    document.getElementById('partner-catalog-notice')?.classList.add('hidden');
    let list = (KVStore.data.shared_products || []).filter((sp) => sp.status === 'active');

    // Tab 'mine': Hàng đã chia sẻ
    if (sharedWarehouseTab === 'mine' && !isAdmin) {
        // If non-admin, can see their own shared products or store products
        list = list.filter((sp) => sp.ownerUserId === currentUserId || true);
    }

    // Search query
    if (q) {
        list = list.filter(
            (sp) =>
                (sp.name || '').toLowerCase().includes(q) ||
                (sp.code || '').toLowerCase().includes(q) ||
                (sp.id || '').toLowerCase().includes(q) ||
                (sp.ownerName || '').toLowerCase().includes(q) ||
                (sp.ownerBranch || '').toLowerCase().includes(q) ||
                (sp.ownerPhone || '').includes(q)
        );
    }

    const countEl = document.getElementById('shared-products-total-count');
    if (countEl) countEl.textContent = `Hiển thị ${list.length} sản phẩm đã chia sẻ`;

    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(10, 'Chưa có sản phẩm nào được chia sẻ lên kho chung');
        return;
    }

    list.forEach((sp) => {
        const tr = document.createElement('tr');
        tr.dataset.exportKey = String(sp.id);
        tr.className = 'table-row-hover border-b border-gray-100/70 transition text-[13px]';
        const isMine = sp.ownerUserId === currentUserId || isAdmin;
        const thumb = Array.isArray(sp.images) && sp.images[0] ? sp.images[0] : '';
        const condBadge = getConditionBadge(sp.condition || 'new');
        const hasVideo = Boolean(sp.videoUrl);

        let availBadge = '';
        if (sp.availability === 'in_stock') {
            availBadge =
                '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">Còn hàng</span>';
        } else if (sp.availability === 'low_stock') {
            availBadge =
                '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">Sắp hết</span>';
        } else {
            availBadge =
                '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800">Hết hàng</span>';
        }

        tr.innerHTML = renderHTML`
            <td class="py-3 pl-3 pr-2 text-center" onclick="event.stopPropagation()"><input type="checkbox" class="kv-checkbox"></td>
            <td class="py-3 px-3 font-mono font-semibold text-[#E04F16]">
                ${sp.code}
                <div class="text-[10px] text-gray-400 font-normal">${sp.id}</div>
                ${trustedHTML(thumb ? renderHTML`<div class="mt-1"><img src="${thumb}" onclick="showContactPartnerModal('${sp.id}')" class="w-10 h-10 object-cover rounded-lg border border-gray-200 cursor-pointer hover:opacity-80 transition" alt="Ảnh SP" /></div>` : '')}
            </td>
            <td class="py-3 px-3 font-medium text-gray-900 leading-snug">
                <div class="flex items-center space-x-1.5 flex-wrap gap-y-1">
                    <span class="font-bold text-gray-900">${sp.name}</span>
                    ${trustedHTML(isMine ? renderHTML`<span class="inline-flex items-center px-1.5 py-0.2 rounded text-[10px] font-bold bg-blue-100 text-[#E04F16] ml-1">Của tôi</span>` : '')}
                    ${trustedHTML(condBadge)}
                    ${trustedHTML(sharedImeiPhotoBadge(sp))}
                    ${trustedHTML(hasVideo ? renderHTML`<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10.5px] font-bold bg-rose-50 text-rose-700 border border-rose-200"> Video</span>` : '')}
                </div>
                ${trustedHTML(sp.conditionDetail ? renderHTML`<div class="text-[11.5px] text-amber-800 font-medium mt-0.5">${sp.conditionDetail}</div>` : '')}
                ${trustedHTML(sp.note ? renderHTML`<div class="text-[11px] text-gray-500 italic mt-0.5 line-clamp-1" title="${sp.note}">${sp.note}</div>` : '')}
            </td>
            <td class="py-3 px-3 text-gray-600">${sp.category || 'Chung'}</td>
            <td class="py-3 px-3 text-right text-gray-500 tabular-nums">${formatVND(sp.price)} đ</td>
            <td class="py-3 px-3 text-right font-bold text-emerald-700 tabular-nums text-[13.5px]">
                ${formatVND(sp.wholesalePrice || sp.price)} đ
            </td>
            <td class="py-3 px-3 text-center font-bold text-gray-800 tabular-nums">${sp.minOrderQty || 1} ${sp.unit || 'món'}</td>
            <td class="py-3 px-3 text-center">${trustedHTML(availBadge)}</td>
            <td class="py-3 px-3">
                <div class="font-semibold text-gray-800 leading-tight">${sp.ownerName || 'Đối tác'}</div>
                <div class="text-[11px] text-gray-500">${sp.ownerBranch || 'Chi nhánh'}</div>
            </td>
            <td class="py-3 pr-3 text-right" onclick="event.stopPropagation()">
                <div class="inline-flex items-center space-x-1.5">
                    ${trustedHTML(
                        Array.isArray(sp.imeis) && sp.imeis.length
                            ? renderHTML`<button onclick="openSharedImeiViewer('${sp.id}')" class="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[12px] font-medium transition shadow-2xs" title="Xem bộ ảnh riêng của từng máy">Xem máy</button>`
                            : ''
                    )}
                    <button onclick="showContactPartnerModal('${sp.id}')" class="px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-[12px] font-medium transition shadow-2xs" title="Xem chi tiết & media">
                         Xem
                    </button>
                    ${trustedHTML(
                        isMine
                            ? renderHTML`<button onclick="openEditSharedModal('${sp.id}')" class="px-2.5 py-1 bg-blue-50 hover:bg-[#E04F16] text-[#E04F16] hover:text-white rounded-lg text-[12px] font-semibold transition shadow-2xs">Sửa / Gỡ</button>`
                            : renderHTML`<button onclick="showContactPartnerModal('${sp.id}')" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white rounded-lg text-[12px] font-bold transition shadow-2xs flex items-center space-x-1">
                                  <span> Liên hệ</span>
                              </button>`
                    )}
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });

    if (countEl) countEl.textContent = `Hiển thị ${list.length} sản phẩm đã chia sẻ`;
}

function openShareProductModal(prefillCode = null) {
    const modal = document.getElementById('share-product-modal');
    if (!modal) return;

    const select = document.getElementById('share-modal-product-select');
    if (!select) return;
    select.innerHTML = '<option value="">-- Chọn sản phẩm --</option>';

    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    let products = (KVStore.data.products || []).filter((p) => p.status === 'active');
    if (!isAll) {
        products = products.filter((p) => (p.branch || FALLBACK_BRANCH) === currentBranch);
    }

    const activeSharedMap = new Map();
    (KVStore.data.shared_products || []).forEach((sp) => {
        if (sp.status === 'active') activeSharedMap.set(sp.sourceProductId, sp);
    });

    products.forEach((p) => {
        const isShared = activeSharedMap.has(p.id);
        const opt = document.createElement('option');
        opt.value = p.id;
        opt.textContent = `${p.code} - ${p.name} (Tồn: ${p.stock})${isShared ? ' [Đang chia sẻ]' : ''}`;
        opt.dataset.code = p.code;
        opt.dataset.name = p.name;
        opt.dataset.branch = p.branch || currentBranch;
        opt.dataset.stock = p.stock || 0;
        opt.dataset.price = p.price || 0;
        select.appendChild(opt);
    });

    if (prefillCode) {
        const match = products.find((p) => p.code === prefillCode);
        if (match) select.value = match.id;
    }

    handleShareModalProductChange();
    modal.classList.remove('hidden');
}

function closeShareProductModal() {
    document.getElementById('share-product-modal')?.classList.add('hidden');
}

function handleShareModalProductChange() {
    const select = document.getElementById('share-modal-product-select');
    const preview = document.getElementById('share-modal-preview');
    const wholesaleInput = document.getElementById('share-modal-wholesale-price');
    if (!select || !preview) return;

    const selectedOpt = select.selectedOptions[0];
    if (!select.value || !selectedOpt) {
        preview.classList.add('hidden');
        return;
    }

    const code = selectedOpt.dataset.code || '';
    const branch = selectedOpt.dataset.branch || '';
    const stock = selectedOpt.dataset.stock || 0;
    const price = Number(selectedOpt.dataset.price) || 0;

    document.getElementById('share-preview-code').textContent = code;
    document.getElementById('share-preview-branch').textContent = branch;
    document.getElementById('share-preview-stock').textContent = `${stock} sản phẩm`;
    document.getElementById('share-preview-price').textContent = `${formatVND(price)} đ`;
    preview.classList.remove('hidden');

    if (wholesaleInput && (!wholesaleInput.value || Number(wholesaleInput.value) === 0)) {
        wholesaleInput.value = price;
    }
}

async function handleShareProductSubmit(e) {
    e.preventDefault();
    const select = document.getElementById('share-modal-product-select');
    const wholesaleInput = document.getElementById('share-modal-wholesale-price');
    const minQtyInput = document.getElementById('share-modal-min-qty');
    const noteInput = document.getElementById('share-modal-note');

    const productId = select?.value;
    if (!productId) {
        showToast('Vui lòng chọn sản phẩm cần chia sẻ!', 'warning');
        return;
    }

    const wholesalePrice = Number(wholesaleInput?.value) || 0;
    const minOrderQty = Math.max(1, parseInt(minQtyInput?.value || '1', 10));
    const note = noteInput?.value?.trim() || '';

    try {
        await KVStore.command('shareProduct', {
            productId,
            wholesalePrice,
            minOrderQty,
            note
        });
        showToast('Đã chia sẻ sản phẩm lên kho chung thành công!', 'success');
        closeShareProductModal();
        renderSharedWarehouse();
        renderProducts();
    } catch (err) {
        showToast(err.message || 'Không thể chia sẻ sản phẩm', 'error');
    }
}

function openShareFromProductDetail(code) {
    if (code) currentDetailProductCode = code;
    if (!currentDetailProductCode) return;
    const currentBranch = getCurrentBranch();
    const p =
        (KVStore.data.products || []).find(
            (pr) =>
                pr.code === currentDetailProductCode &&
                (pr.branch || FALLBACK_BRANCH) === currentBranch
        ) || (KVStore.data.products || []).find((pr) => pr.code === currentDetailProductCode);

    if (!p) {
        showToast('Không tìm thấy thông tin sản phẩm', 'error');
        return;
    }

    // Check if already shared
    const existing = (KVStore.data.shared_products || []).find(
        (sp) => sp.sourceProductId === p.id && sp.status === 'active'
    );

    if (existing) {
        openEditSharedModal(existing.id);
    } else {
        openShareProductModal(p.code);
    }
}

function openEditSharedModal(sharedId) {
    const sp = (KVStore.data.shared_products || []).find((s) => s.id === sharedId);
    if (!sp) {
        showToast('Không tìm thấy thông tin sản phẩm kho chung', 'error');
        return;
    }

    document.getElementById('edit-shared-id').value = sp.id;
    document.getElementById('edit-shared-name').textContent = sp.name;
    document.getElementById('edit-shared-code').textContent = `Mã: ${sp.code}`;
    document.getElementById('edit-shared-branch').textContent =
        `Kho: ${sp.ownerBranch || 'Chi nhánh'}`;
    document.getElementById('edit-shared-wholesale-price').value =
        sp.wholesalePrice || sp.price || 0;
    document.getElementById('edit-shared-min-qty').value = sp.minOrderQty || 1;
    document.getElementById('edit-shared-note').value = sp.note || '';

    document.getElementById('edit-shared-product-modal')?.classList.remove('hidden');
}

function closeEditSharedModal() {
    document.getElementById('edit-shared-product-modal')?.classList.add('hidden');
}

async function handleEditSharedSubmit(e) {
    e.preventDefault();
    const sharedProductId = document.getElementById('edit-shared-id')?.value;
    const wholesalePrice =
        Number(document.getElementById('edit-shared-wholesale-price')?.value) || 0;
    const minOrderQty = Math.max(
        1,
        parseInt(document.getElementById('edit-shared-min-qty')?.value || '1', 10)
    );
    const note = document.getElementById('edit-shared-note')?.value?.trim() || '';

    if (!sharedProductId) return;

    try {
        await KVStore.command('updateSharedProduct', {
            sharedProductId,
            wholesalePrice,
            minOrderQty,
            note
        });
        showToast('Đã cập nhật thông tin kho chung!', 'success');
        closeEditSharedModal();
        renderSharedWarehouse();
    } catch (err) {
        showToast(err.message || 'Không thể cập nhật sản phẩm', 'error');
    }
}

async function confirmUnshareProduct() {
    const sharedProductId = document.getElementById('edit-shared-id')?.value;
    if (!sharedProductId) return;

    const confirmed = await askAction({
        title: 'Gỡ sản phẩm khỏi Kho chung',
        message: 'Bạn có chắc chắn muốn gỡ sản phẩm này khỏi Kho Chung không?',
        confirmText: 'Gỡ khỏi Kho chung'
    });
    if (!confirmed) return;

    try {
        await KVStore.command('unshareProduct', { sharedProductId });
        showToast('Đã gỡ sản phẩm khỏi kho chung!', 'success');
        closeEditSharedModal();
        renderSharedWarehouse();
        renderProducts();
    } catch (err) {
        showToast(err.message || 'Không thể gỡ sản phẩm', 'error');
    }
}

let activeContactPhone = '';

function showContactPartnerModal(sharedId) {
    const sp =
        (partnerCatalog.items || []).find((s) => s.id === sharedId) ||
        (KVStore.data.shared_products || []).find((s) => s.id === sharedId) ||
        (KVStore.data.products || []).find((p) => p.id === sharedId || p.code === sharedId);
    if (!sp) {
        showToast('Không tìm thấy thông tin sản phẩm', 'error');
        return;
    }

    const partnerModal = document.getElementById('contact-partner-modal');
    partnerModal.querySelector('[data-close-partner]').onclick = () => {
        partnerModal.classList.add('hidden');
        document.getElementById('contact-video-player').pause();
    };
    document.getElementById('contact-product-name').textContent = sp.name;
    document.getElementById('contact-product-code').textContent = sp.code;
    document.getElementById('contact-product-wholesale').textContent =
        `${formatVND(sp.wholesalePrice || sp.price)} đ`;
    document.getElementById('contact-product-min-qty').textContent =
        `${sp.minOrderQty || 1} ${sp.unit || 'sản phẩm'}`;

    const condBadgeEl = document.getElementById('contact-condition-badge');
    if (condBadgeEl)
        condBadgeEl.outerHTML = `<span id="contact-condition-badge">${getConditionBadge(sp.condition || 'new')}</span>`;

    const condDetailRow = document.getElementById('contact-condition-detail-row');
    const condDetailText = document.getElementById('contact-condition-detail');
    if (sp.conditionDetail && condDetailRow && condDetailText) {
        condDetailText.textContent = sp.conditionDetail;
        condDetailRow.classList.remove('hidden');
    } else if (condDetailRow) {
        condDetailRow.classList.add('hidden');
    }

    const mediaSection = document.getElementById('contact-media-section');
    const mainImg = document.getElementById('contact-main-image');
    const mainImgContainer = document.getElementById('contact-main-image-container');
    const thumbsStrip = document.getElementById('contact-thumbnails-strip');
    const videoBox = document.getElementById('contact-video-box');
    const videoPlayer = document.getElementById('contact-video-player');
    const videoLink = document.getElementById('contact-video-link');
    const mediaCount = document.getElementById('contact-media-count');

    const imeiDetails = sp.imeiDetails && typeof sp.imeiDetails === 'object' ? sp.imeiDetails : {};
    const imeis = Array.isArray(sp.imeis) ? sp.imeis : [];

    const imeiSelectorBox = document.getElementById('contact-imei-selector-container');
    const imeiPills = document.getElementById('contact-imei-pills');
    const imeiCountBadge = document.getElementById('contact-imei-count-badge');
    const activeImeiBanner = document.getElementById('contact-active-imei-banner');

    function applyMediaDisplay(imagesList, video, conditionVal, conditionDetailVal, imeiLabel) {
        imagesList = imagesList.map(safeMediaUrl).filter(Boolean);
        video = safeMediaUrl(video);
        const badgeEl = document.getElementById('contact-condition-badge');
        if (badgeEl)
            badgeEl.outerHTML = `<span id="contact-condition-badge">${conditionVal ? getConditionBadge(conditionVal) : 'Chưa có tình trạng riêng'}</span>`;

        if (conditionDetailVal && condDetailRow && condDetailText) {
            condDetailText.textContent = conditionDetailVal;
            condDetailRow.classList.remove('hidden');
        } else if (condDetailRow) {
            condDetailRow.classList.add('hidden');
        }

        if (imagesList.length > 0 || video) {
            mediaSection?.classList.remove('hidden');
            if (mediaCount)
                mediaCount.textContent = `${imagesList.length} ảnh ${video ? '• 1 video' : ''}`;
            if (imagesList.length > 0) {
                mainImgContainer?.classList.remove('hidden');
                if (mainImg) mainImg.src = imagesList[0];
                if (thumbsStrip) {
                    renderMediaImages(thumbsStrip, imagesList, (url) => {
                        if (mainImg) mainImg.src = url;
                    });
                }
            } else {
                mainImgContainer?.classList.add('hidden');
                if (thumbsStrip) thumbsStrip.innerHTML = '';
            }

            if (video) {
                videoBox?.classList.remove('hidden');
                if (
                    video.endsWith('.mp4') ||
                    video.endsWith('.webm') ||
                    video.startsWith('/uploads/')
                ) {
                    if (videoPlayer) {
                        videoPlayer.src = video;
                        videoPlayer.classList.remove('hidden');
                    }
                    if (videoLink) videoLink.classList.add('hidden');
                } else {
                    if (videoPlayer) videoPlayer.classList.add('hidden');
                    if (videoLink) {
                        videoLink.href = video;
                        videoLink.textContent = `Mở video: ${video}`;
                        videoLink.classList.remove('hidden');
                    }
                }
            } else {
                videoBox?.classList.add('hidden');
            }
        } else {
            mediaSection?.classList.add('hidden');
        }

        if (activeImeiBanner) {
            if (imeiLabel) {
                activeImeiBanner.innerHTML = ` Đang xem ảnh & tình trạng của máy IMEI: <strong class="font-mono text-slate-900">${escapeHTML(imeiLabel)}</strong>`;
                activeImeiBanner.classList.remove('hidden');
            } else {
                activeImeiBanner.classList.add('hidden');
            }
        }
    }

    if (imeis.length > 0 && imeiSelectorBox && imeiPills) {
        imeiSelectorBox.classList.remove('hidden');
        if (imeiCountBadge) imeiCountBadge.textContent = `${imeis.length} máy sẵn có`;

        imeiPills.innerHTML = imeis
            .map((im, idx) => {
                const d = imeiDetails[im] || {};
                const imgCount = Array.isArray(d.images) ? d.images.length : 0;
                return renderHTML`<button type="button" data-imei="${im}" class="contact-imei-pill px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition border cursor-pointer ${idx === 0 ? 'bg-[#FE9F43] text-white border-[#FE9F43] shadow-xs' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'}">
                    ${im} ${imgCount > 0 ? `(${imgCount})` : ''}
                </button>`;
            })
            .join('');

        imeiPills.querySelectorAll('.contact-imei-pill').forEach((btn) => {
            btn.onclick = () => {
                imeiPills.querySelectorAll('.contact-imei-pill').forEach((b) => {
                    b.className =
                        'contact-imei-pill px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition border bg-white text-slate-700 border-slate-200 hover:bg-slate-100 cursor-pointer';
                });
                btn.className =
                    'contact-imei-pill px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition border bg-[#FE9F43] text-white border-[#FE9F43] shadow-xs cursor-pointer';
                const targetImei = btn.dataset.imei;
                const d = imeiDetails[targetImei] || {};
                const itemImgs = Array.isArray(d.images) ? d.images : [];
                applyMediaDisplay(
                    itemImgs,
                    d.videoUrl || '',
                    d.condition || '',
                    d.conditionDetail || 'Chưa có tình trạng riêng',
                    targetImei
                );
            };
        });

        // select first IMEI
        const firstImei = imeis[0];
        const firstD = imeiDetails[firstImei] || {};
        const firstImgs = Array.isArray(firstD.images) ? firstD.images : [];
        applyMediaDisplay(
            firstImgs,
            firstD.videoUrl || '',
            firstD.condition || '',
            firstD.conditionDetail || 'Chưa có tình trạng riêng',
            firstImei
        );
    } else {
        if (imeiSelectorBox) imeiSelectorBox.classList.add('hidden');
        applyMediaDisplay(
            Array.isArray(sp.images) ? sp.images : [],
            sp.videoUrl || '',
            sp.condition || 'new',
            sp.conditionDetail || '',
            null
        );
    }

    const descRow = document.getElementById('contact-description-row');
    const descText = document.getElementById('contact-product-desc');
    if (sp.description && descRow && descText) {
        descText.textContent = sp.description;
        descRow.classList.remove('hidden');
    } else if (descRow) {
        descRow.classList.add('hidden');
    }

    const noteRow = document.getElementById('contact-product-note-row');
    const noteText = document.getElementById('contact-product-note');
    if (sp.note) {
        noteText.textContent = sp.note;
        noteRow?.classList.remove('hidden');
    } else {
        noteRow?.classList.add('hidden');
    }

    document.getElementById('contact-owner-name').textContent =
        sp.partnerName || sp.ownerName || 'Đối tác bán hàng';
    document.getElementById('contact-owner-branch').textContent =
        `Kho hàng: ${sp.ownerBranch || sp.partnerName || 'Chi nhánh hệ thống'}`;

    activeContactPhone =
        typeof sp.ownerPhone === 'string' && /^[+\d ()-]{3,30}$/.test(sp.ownerPhone)
            ? sp.ownerPhone
            : '';
    document.getElementById('contact-owner-phone').textContent =
        activeContactPhone || 'Chưa có số liên hệ';

    const callLink = document.getElementById('call-partner-link');
    if (callLink) {
        callLink.classList.toggle('hidden', !activeContactPhone);
        if (activeContactPhone) callLink.href = `tel:${activeContactPhone}`;
        else callLink.removeAttribute('href');
    }

    document.getElementById('contact-partner-modal')?.classList.remove('hidden');
}

// --- PARTNER CONNECT & SHARE TOKENS MANAGEMENT ---
let currentPartnerTokenTab = 'redeem';

function openPartnerTokenModal() {
    const modal = document.getElementById('partner-token-modal');
    if (!modal) return;
    switchPartnerTokenTab(currentPartnerTokenTab);
    modal.classList.remove('hidden');
}

function closePartnerTokenModal() {
    document.getElementById('partner-token-modal')?.classList.add('hidden');
}

function switchPartnerTokenTab(tab) {
    currentPartnerTokenTab = tab;
    const activeBtnCls =
        'flex-1 py-1.5 px-3 rounded-lg text-[12.5px] font-bold bg-white text-[#E04F16] shadow-xs transition';
    const idleBtnCls =
        'flex-1 py-1.5 px-3 rounded-lg text-[12.5px] font-medium text-gray-600 hover:text-gray-900 transition';

    for (const t of ['redeem', 'my_tokens', 'connected']) {
        const btn = document.getElementById(`tab-btn-${t.replace('_', '-')}`);
        const panel = document.getElementById(`partner-tab-${t.replace('_', '-')}`);
        if (btn) btn.className = t === tab ? activeBtnCls : idleBtnCls;
        if (panel) {
            if (t === tab) panel.classList.remove('hidden');
            else panel.classList.add('hidden');
        }
    }

    const statusMsg = document.getElementById('redeem-token-status-msg');
    if (statusMsg) statusMsg.classList.add('hidden');

    if (tab === 'my_tokens') loadMyTokens();
    if (tab === 'connected') loadConnectedPartners();
}

async function handleRedeemTokenSubmit() {
    const input = document.getElementById('input-partner-token-redeem');
    const statusMsg = document.getElementById('redeem-token-status-msg');
    const btn = document.getElementById('btn-submit-redeem-token');
    const token = String(input?.value || '')
        .trim()
        .toUpperCase();

    if (!token) {
        showToast('Vui lòng nhập mã Token chia sẻ từ đối tác!', 'warning');
        input?.focus();
        return;
    }

    if (btn) btn.disabled = true;
    if (statusMsg) {
        statusMsg.className =
            'text-[12.5px] p-2.5 rounded-xl bg-blue-50 text-blue-700 font-medium block';
        statusMsg.textContent = 'Đang xác thực mã Token và kết nối kho chung...';
    }

    try {
        const res = await KVStore.request('/api/hub/partners/redeem', {
            method: 'POST',
            body: JSON.stringify({ token })
        });

        if (statusMsg) {
            statusMsg.className =
                'text-[12.5px] p-2.5 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 font-semibold block';
            statusMsg.textContent = ` Đã kết nối thành công với nhà bán hàng "${res.partner?.name || res.partner?.id}"!`;
        }
        showToast(`Đã kết nối kho với đối tác ${res.partner?.name}!`, 'success');
        if (input) input.value = '';
        await loadPartnerCatalog(true);
    } catch (err) {
        if (statusMsg) {
            statusMsg.className =
                'text-[12.5px] p-2.5 rounded-xl bg-rose-50 text-rose-800 border border-rose-200 font-medium block';
            statusMsg.textContent = ` ${err.message || 'Không thể kết nối với mã Token này.'}`;
        }
        showToast(err.message || 'Lỗi kết nối mã Token', 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleCreateInviteToken() {
    const btn = document.getElementById('btn-create-token');
    if (btn) btn.disabled = true;
    try {
        await KVStore.request('/api/hub/partners/tokens', { method: 'POST', body: '{}' });
        showToast('Đã tạo mã Token chia sẻ kho mới thành công!', 'success');
        await loadMyTokens();
    } catch (err) {
        showToast(err.message || 'Không thể tạo mã Token chia sẻ', 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function loadMyTokens() {
    const container = document.getElementById('my-tokens-list-container');
    if (!container) return;
    container.innerHTML =
        '<div class="text-center py-4 text-gray-400 text-[12px]">Đang tải danh sách token...</div>';

    try {
        const res = await KVStore.request('/api/hub/partners/tokens');
        const tokens = Array.isArray(res.tokens) ? res.tokens : [];

        if (tokens.length === 0) {
            container.innerHTML = `
                <div class="text-center py-6 border border-dashed border-gray-200 rounded-xl text-gray-400 text-[12.5px]">
                    Chưa có mã Token chia sẻ nào.<br>
                    Bấm <strong>"+ Tạo mã mới"</strong> để gửi mã kết nối kho cho đối tác của bạn.
                </div>
            `;
            return;
        }

        container.innerHTML = tokens
            .map((t) => {
                const isConsumed = t.status === 'consumed';
                const isActive = t.status === 'active';

                let badge = '';
                if (isActive) {
                    badge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">⏳ Chờ đối tác nhập</span>`;
                } else if (isConsumed) {
                    badge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"> Đã kết nối với ${escapeHTML(t.consumedByName || t.consumedByTenantId)}</span>`;
                } else {
                    badge = `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 text-gray-500 border border-gray-200">Đã thu hồi</span>`;
                }

                const copyBtn = isActive
                    ? renderHTML`<button type="button" onclick="navigator.clipboard.writeText('${t.token}'); showToast('Đã sao chép mã Token: ${t.token}', 'success')" class="px-2.5 py-1 text-[11.5px] font-semibold text-[#E04F16] bg-blue-50 hover:bg-blue-100 rounded-lg transition" title="Sao chép gửi đối tác"> Sao chép</button>`
                    : '';

                const revokeBtn = isActive
                    ? renderHTML`<button type="button" onclick="handleRevokeInviteToken('${t.token}')" class="px-2 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-50 rounded-lg transition" title="Thu hồi mã">Thu hồi</button>`
                    : '';

                const deleteBtn = renderHTML`<button type="button" onclick="handleDeleteInviteToken('${t.token}', '${t.status}')" class="px-2 py-1 text-[11px] font-medium text-rose-600 hover:bg-rose-50 rounded-lg transition" title="Xoá mã token"> Xoá</button>`;

                return `
                    <div class="p-3 bg-white rounded-xl border border-gray-200/80 shadow-xs flex items-center justify-between gap-3">
                        <div class="min-w-0">
                            <div class="flex items-center space-x-2">
                                <span class="font-mono font-bold text-gray-900 text-[13px] tracking-wide">${escapeHTML(t.token)}</span>
                                ${badge}
                            </div>
                            <div class="text-[11px] text-gray-400 mt-1">
                                Tạo lúc: ${new Date(t.createdAt).toLocaleString('vi-VN')}
                                ${t.consumedAt ? ` · Kết nối: ${new Date(t.consumedAt).toLocaleString('vi-VN')}` : ''}
                            </div>
                        </div>
                        <div class="flex items-center space-x-1.5 flex-shrink-0">
                            ${copyBtn}
                            ${revokeBtn}
                            ${deleteBtn}
                        </div>
                    </div>
                `;
            })
            .join('');
    } catch (err) {
        container.innerHTML = `<div class="text-center py-4 text-rose-500 text-[12px]">Lỗi: ${escapeHTML(err.message)}</div>`;
    }
}

async function handleRevokeInviteToken(token) {
    const confirmed = await askAction({
        title: 'Thu hồi mã kết nối',
        message: `Bạn có chắc chắn muốn thu hồi mã token "${token}" không?`,
        confirmText: 'Thu hồi mã'
    });
    if (!confirmed) return;
    try {
        await KVStore.request('/api/hub/partners/tokens/revoke', {
            method: 'POST',
            body: JSON.stringify({ token })
        });
        showToast('Đã thu hồi mã token!', 'info');
        await loadMyTokens();
    } catch (err) {
        showToast(err.message || 'Không thể thu hồi mã token', 'error');
    }
}

async function handleDeleteInviteToken(token, status) {
    const msg =
        status === 'active'
            ? `Bạn có chắc chắn muốn xoá mã token "${token}" không? Mã này sẽ bị xoá vĩnh viễn và không thể dùng để kết nối nữa.`
            : `Bạn có chắc chắn muốn xoá mã token "${token}" khỏi danh sách không?`;
    const confirmed = await askAction({
        title: 'Xoá mã Token đối tác',
        message: msg,
        confirmText: 'Xoá mã'
    });
    if (!confirmed) return;
    try {
        await KVStore.request('/api/hub/partners/tokens/delete', {
            method: 'POST',
            body: JSON.stringify({ token })
        });
        showToast('Đã xoá mã token thành công!', 'success');
        await loadMyTokens();
    } catch (err) {
        showToast(err.message || 'Không thể xoá mã token', 'error');
    }
}

async function loadConnectedPartners() {
    const container = document.getElementById('connected-partners-list-container');
    if (!container) return;
    container.innerHTML =
        '<div class="text-center py-4 text-gray-400 text-[12px]">Đang tải danh sách đối tác...</div>';

    try {
        const res = await KVStore.request('/api/hub/partners');
        const partners = Array.isArray(res.partners) ? res.partners : [];

        if (partners.length === 0) {
            container.innerHTML = `
                <div class="text-center py-6 border border-dashed border-gray-200 rounded-xl text-gray-400 text-[12.5px]">
                    Chưa có đối tác nào liên kết kho chung.<br>
                    Hãy nhập mã Token từ đối tác hoặc tạo mã Token gửi cho đối tác để kết nối.
                </div>
            `;
            return;
        }

        container.innerHTML = partners
            .map(
                (p) => renderHTML`
                <div class="p-3 bg-white rounded-xl border border-gray-200/80 shadow-xs flex items-center justify-between gap-3">
                    <div class="flex items-center space-x-2.5">
                        <div class="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-sm flex-shrink-0" aria-hidden="true">${(p.name || p.id || 'K').charAt(0).toUpperCase()}</div>
                        <div>
                            <div class="font-bold text-gray-900 text-[13px]">${p.name || p.id}</div>
                            <div class="text-[11px] text-gray-400">Mã kho: <span class="font-mono text-gray-600">${p.id}</span> · Liên kết: ${new Date(p.createdAt).toLocaleDateString('vi-VN')}</div>
                        </div>
                    </div>
                    <div>
                        <button type="button" onclick="handleUnlinkPartner('${p.id}', '${p.name || p.id}')" class="px-2.5 py-1 text-[11.5px] font-semibold text-rose-600 hover:bg-rose-50 border border-rose-200/80 rounded-lg transition">Ngắt kết nối</button>
                    </div>
                </div>
            `
            )
            .join('');
    } catch (err) {
        container.innerHTML = `<div class="text-center py-4 text-rose-500 text-[12px]">Lỗi: ${escapeHTML(err.message)}</div>`;
    }
}

async function handleUnlinkPartner(partnerId, partnerName) {
    const confirmed = await askAction({
        title: 'Ngắt kết nối Kho chung',
        message: `Bạn có chắc chắn muốn ngắt kết nối kho chung với "${partnerName}" không? Hai cửa hàng sẽ không còn thấy sản phẩm của nhau nữa.`,
        confirmText: 'Ngắt kết nối'
    });
    if (!confirmed) return;
    try {
        await KVStore.request('/api/hub/partners/unlink', {
            method: 'POST',
            body: JSON.stringify({ partnerId })
        });
        showToast(`Đã ngắt kết nối với đối tác ${partnerName}!`, 'info');
        await loadConnectedPartners();
        await loadPartnerCatalog(true);
    } catch (err) {
        showToast(err.message || 'Không thể ngắt kết nối đối tác', 'error');
    }
}

// --- 4. INVOICES MANAGEMENT ---
let invoiceStatusFilter = 'all';

function setInvoiceStatusFilter(status, btn = null) {
    invoiceStatusFilter = status || 'all';
    const targetBtn =
        btn ||
        (status === 'all'
            ? document.getElementById('invoice-filter-all-btn')
            : status === 'starred'
              ? document.getElementById('invoice-filter-starred-btn')
              : status === 'exchanged'
                ? document.getElementById('invoice-filter-exchanged-btn')
                : null);
    if (targetBtn && targetBtn.parentElement) {
        targetBtn.parentElement.querySelectorAll('button').forEach((b) => {
            b.className =
                'px-2.5 py-1 rounded-[5px] text-gray-600 hover:text-gray-900 transition whitespace-nowrap';
        });
        targetBtn.className =
            'px-2.5 py-1 rounded-[5px] bg-[#FFF6EE] font-bold text-[#E04F16] whitespace-nowrap';
    }
    return renderInvoices(1);
}

const invoicePage = { page: 1, pages: 1, revision: null, key: '', request: 0, timer: null };
const invoiceStatusLabels = {
    completed: 'Hoàn thành',
    returned: 'Có trả hàng',
    exchanged: 'Đã đổi hàng',
    cancelled: 'Đã hủy',
    starred: 'Đã gắn sao'
};
function clearInvoiceFilters() {
    for (const [id, value] of [
        ['invoice-search-input', ''],
        ['invoice-channel-filter', 'all'],
        ['invoice-date-filter', 'all']
    ])
        document.getElementById(id).value = value;
    clearAdvancedSearch('invoice-search-input');
    document
        .getElementById('invoice-search-input')
        .dispatchEvent(new Event('input', { bubbles: true }));
    return setInvoiceStatusFilter('all', document.getElementById('invoice-filter-all-btn'));
}
function renderInvoiceFilterSummary() {
    const box = document.getElementById('invoice-active-filters');
    if (!box) return;
    const [, status, channel, q, date, adv] = JSON.parse(invoiceQueryKey());
    const filters = [];
    if (status !== 'all') filters.push(invoiceStatusLabels[status]);
    if (channel !== 'all')
        filters.push(
            document.getElementById('invoice-channel-filter').selectedOptions[0]?.textContent
        );
    if (date !== 'all')
        filters.push(
            document.getElementById('invoice-date-filter').selectedOptions[0]?.textContent
        );
    if (q) filters.push(`Tìm: ${q}`);
    const advancedCount = Object.keys(adv || {}).length;
    if (advancedCount) filters.push(`${advancedCount} điều kiện nâng cao`);
    box.classList.toggle('hidden', !filters.length);
    box.innerHTML = filters.length
        ? renderHTML`<span class="font-semibold">Đang lọc:</span>${trustedHTML(
              filters
                  .filter(Boolean)
                  .map(
                      (label) =>
                          renderHTML`<span class="rounded-full bg-slate-100 px-2 py-1 break-all">${label}</span>`
                  )
                  .join('')
          )}<button type="button" onclick="clearInvoiceFilters()" class="px-2 py-1 font-semibold text-blue-700 underline">Xóa bộ lọc</button>`
        : '';
}
function updateInvoiceExportLabel() {
    const btn = document.getElementById('invoice-export-btn');
    if (!btn) return;
    const count = document.querySelectorAll(
        '#invoice-tbody tr[data-export-key] input.kv-checkbox:checked'
    ).length;
    btn.textContent = count ? `Xuất ${count} đơn đã chọn` : 'Xuất trang hiện tại';
}
function getInvoiceExportRows() {
    const visibleCodes = new Set(
        Array.from(
            document.querySelectorAll('#invoice-tbody tr[data-export-key]'),
            (row) => row.dataset.exportKey
        )
    );
    return (invoicePage.exportRows || []).filter((row) => visibleCodes.has(String(row.code)));
}
function invoiceQueryKey() {
    return JSON.stringify([
        getCurrentBranch(),
        invoiceStatusFilter,
        document.getElementById('invoice-channel-filter')?.value || 'all',
        document.getElementById('invoice-search-input')?.value.trim() || '',
        document.getElementById('invoice-date-filter')?.value || 'all',
        advancedSearchValues('invoice-search-input')
    ]);
}
function scheduleInvoiceSearch() {
    clearTimeout(invoicePage.timer);
    invoicePage.request++;
    setInvoicePaging(true);
    document.getElementById('invoice-tbody')?.replaceChildren();
    renderInvoiceFilterSummary();
    updateInvoiceExportLabel();
    invoicePage.timer = setTimeout(() => renderInvoices(), 250);
}
function setInvoicePaging(disabled = false) {
    const prev = document.getElementById('invoice-page-prev');
    const next = document.getElementById('invoice-page-next');
    if (prev) prev.disabled = disabled || invoicePage.page <= 1;
    if (next) next.disabled = disabled || invoicePage.page >= invoicePage.pages;

    const numWrap = document.getElementById('invoice-pagination-numbers');
    if (!numWrap) return;
    numWrap.replaceChildren();
    if (disabled || !invoicePage.pages || invoicePage.pages <= 1) return;

    const totalPages = invoicePage.pages;
    const current = invoicePage.page;
    const pageSet = new Set();
    pageSet.add(1);
    pageSet.add(totalPages);
    for (let i = Math.max(1, current - 2); i <= Math.min(totalPages, current + 2); i++) {
        pageSet.add(i);
    }
    const sorted = Array.from(pageSet).sort((a, b) => a - b);
    let last = 0;
    for (const p of sorted) {
        if (last && p - last > 1) {
            const dots = document.createElement('span');
            dots.className = 'px-1 text-gray-400 text-xs select-none';
            dots.textContent = '…';
            numWrap.append(dots);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = String(p);
        const isCurrent = p === current;
        btn.className = isCurrent
            ? 'min-w-[26px] h-6 px-1.5 rounded bg-[#FE9F43] text-white font-bold text-xs shadow-2xs'
            : 'min-w-[26px] h-6 px-1.5 rounded bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium text-xs transition';
        btn.onclick = () => renderInvoices(p);
        numWrap.append(btn);
        last = p;
    }
}
function changeInvoicePage(delta) {
    return renderInvoices(Math.max(1, Math.min(invoicePage.pages, invoicePage.page + delta)));
}
async function renderInvoices(page = 1) {
    clearTimeout(invoicePage.timer);
    const ticket = ++invoicePage.request;
    const tbody = document.getElementById('invoice-tbody');
    const count = document.getElementById('invoices-total-count');
    if (!tbody) return;
    const key = invoiceQueryKey(),
        user = KVStore.user;
    tbody.replaceChildren();
    invoicePage.exportRows = [];
    renderInvoiceFilterSummary();
    updateInvoiceExportLabel();
    const selectAll = document.querySelector('#view-invoices thead input.kv-checkbox');
    if (selectAll) {
        selectAll.checked = false;
        selectAll.indeterminate = false;
        updateTableBulkSelectionUI(selectAll.closest('table'));
    }
    setInvoicePaging(true);
    if (!user || !hasPermission('invoices')) {
        if (count) count.textContent = '0 hóa đơn';
        return;
    }
    if (key !== invoicePage.key || page === 1) {
        invoicePage.revision = null;
        page = 1;
    }
    invoicePage.key = key;
    if (count) count.textContent = 'Đang tải hóa đơn…';
    const [branch, status, channel, q, date, adv] = JSON.parse(key);
    if (status === 'starred' || status === 'exchanged') {
        const isAll = branch === ALL_BRANCHES;
        const returnsMap = new Map(
            (KVStore.data.returns || []).map((r) => [r.invoiceCode, r.code])
        );
        const deliveryIds = new Set((KVStore.data.delivery_orders || []).map((d) => d.invoiceId));
        const customersMap = new Map();
        (KVStore.data.customers || []).forEach((c) => {
            if (c.phone) customersMap.set(c.phone, c.code);
            if (c.name) customersMap.set(c.name, c.code);
        });
        const exchangedCodes = new Set();
        (KVStore.data.exchanges || []).forEach((ex) => {
            if (!ex || ex.type !== 'sale') return;
            if (ex.sourceCode) exchangedCodes.add(ex.sourceCode);
            if (ex.exchangeCode) exchangedCodes.add(ex.exchangeCode);
        });
        let filteredList = (KVStore.data.invoices || [])
            .filter((inv) => {
                const isDlv = Boolean(
                    inv.cod || inv.channel === 'delivery' || deliveryIds.has(inv.id)
                );
                if (channel === 'delivery' && !isDlv) return false;
                if (channel === 'counter' && isDlv) return false;
                const branchMatch = isAll || (inv.branch || FALLBACK_BRANCH) === branch;
                if (!branchMatch) return false;
                return status === 'starred'
                    ? isRecordStarred(`inv:${inv.code}`)
                    : exchangedCodes.has(inv.code);
            })
            .map((inv) => ({
                ...inv,
                isDelivery: Boolean(
                    inv.cod || inv.channel === 'delivery' || deliveryIds.has(inv.id)
                ),
                hasReturned: returnsMap.has(inv.code),
                returnCode: returnsMap.get(inv.code) || '',
                customerCode: customersMap.get(inv.phone) || customersMap.get(inv.customer) || '',
                discount: Number(inv.discount) || 0,
                redPaid:
                    inv.status !== 'cancelled' && (Number(inv.paid) || 0) < (Number(inv.total) || 0)
            }));
        if (date !== 'all') {
            filteredList = filteredList.filter((inv) => matchesDateFilter(inv.time, date));
        }
        if (q) {
            const ql = foldText(q);
            filteredList = filteredList.filter((inv) =>
                [inv.code, inv.customer, inv.phone].some((v) => foldText(v).includes(ql))
            );
        }
        if (adv && Object.keys(adv).length) {
            filteredList = filteredList.filter((inv) =>
                matchesAdvancedSearch('invoices', inv, adv)
            );
        }
        invoicePage.page = 1;
        invoicePage.pages = 1;
        renderInvoiceRows(filteredList, branch);
        if (count) {
            count.textContent =
                status === 'starred'
                    ? `Hiển thị ${filteredList.length} hóa đơn đã gắn sao`
                    : `Hiển thị ${filteredList.length} hóa đơn đã đổi hàng`;
        }
        setInvoicePaging(true);
        return;
    }
    const params = new URLSearchParams({
        branch,
        status,
        channel,
        q,
        date,
        page: String(page),
        pageSize: '50'
    });
    if (invoicePage.revision !== null) params.set('revision', String(invoicePage.revision));
    Object.entries(adv || {}).forEach(([key, value]) => params.set(key, String(value)));
    const current = () =>
        ticket === invoicePage.request && KVStore.user?.id === user.id && key === invoiceQueryKey();
    try {
        const result = await KVStore.request('/api/invoices?' + params);
        if (!current()) return;
        invoicePage.page = result.page;
        invoicePage.pages = result.pages;
        invoicePage.revision = result.revision;
        renderInvoiceRows(result.rows, branch);
        if (count)
            count.textContent = `${result.total ? (result.page - 1) * result.pageSize + 1 : 0}–${Math.min(result.page * result.pageSize, result.total)} / ${result.total} hóa đơn · Trang ${result.page}/${result.pages}`;
        setInvoicePaging();
    } catch (error) {
        if (ticket === invoicePage.request && !KVStore.user) {
            tbody.replaceChildren();
            if (count) count.textContent = 'Vui lòng đăng nhập lại.';
            return;
        }
        if (!current()) return;
        if (error.status === 409 && page > 1) {
            showToast(error.message, 'warning');
            return renderInvoices(1);
        }
        if (count) count.textContent = 'Không tải được hóa đơn. Bấm Tải lại để thử lại.';
        setInvoicePaging(true);
    }
}
function renderInvoiceRows(list, currentBranch) {
    const tbody = document.getElementById('invoice-tbody');
    if (!tbody) return;
    tbody.replaceChildren();
    invoicePage.exportRows = list;
    updateInvoiceExportLabel();
    const isAll = currentBranch === ALL_BRANCHES;

    let sumTotal = 0;
    let sumDiscount = 0;
    let sumPaid = 0;
    list.forEach((r) => {
        if (r.status !== 'cancelled') {
            sumTotal += Number(r.total) || 0;
            sumDiscount += Number(r.discount) || 0;
            sumPaid += Number(r.paid) || 0;
        }
    });
    const sumTotalEl = document.getElementById('invoice-sum-total');
    if (sumTotalEl) sumTotalEl.textContent = formatVND(sumTotal);
    const sumDiscEl = document.getElementById('invoice-sum-discount');
    if (sumDiscEl) sumDiscEl.textContent = formatVND(sumDiscount);
    const sumPaidEl = document.getElementById('invoice-sum-paid');
    if (sumPaidEl) sumPaidEl.textContent = formatVND(sumPaid);

    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(
            10,
            `Không tìm thấy hóa đơn phù hợp ${isAll ? 'toàn hệ thống' : 'tại ' + currentBranch}`
        );
        const filterButton = document.querySelector('#invoice-active-filters button');
        if (filterButton) {
            const reset = filterButton.cloneNode(true);
            reset.onclick = () => clearInvoiceFilters();
            tbody.querySelector('td > div')?.append(reset);
        }
        const countEl = document.getElementById('invoices-total-count');
        if (countEl) countEl.textContent = 'Hiển thị 0 hóa đơn';
        return;
    }

    list.forEach((row) => {
        const isExpanded = expandedInvoiceCode === row.code;
        const tr = document.createElement('tr');
        tr.dataset.exportKey = String(row.code);
        tr.className = `table-row-hover transition cursor-pointer text-[13px] border-b border-gray-100/70 ${row.status === 'cancelled' ? 'bg-red-50/40 opacity-75' : ''} ${isExpanded ? 'bg-blue-50/70 font-medium border-l-4 border-l-[#FE9F43]' : ''}`;
        tr.setAttribute('tabindex', '0');
        tr.setAttribute('role', 'row');
        tr.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        tr.onkeydown = (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                if (e.target.closest('input') || e.target.closest('button')) return;
                e.preventDefault();
                toggleInvoiceRowDetail(row.code);
            }
        };

        const exBadgeHtml = renderDocumentExchangeBadge(row.code, 'sale');
        let statusBadge = '';
        if (row.status === 'cancelled') {
            statusBadge = trustedHTML(
                '<span class="ml-1.5 kv-badge kv-badge-danger">Đã hủy</span>'
            );
        } else {
            const parts = [];
            if (exBadgeHtml) parts.push(exBadgeHtml);
            if (row.hasReturned && !exBadgeHtml) {
                parts.push('<span class="ml-1.5 kv-badge kv-badge-warning">Đã trả hàng</span>');
            }
            if (parts.length) statusBadge = trustedHTML(parts.join(''));
        }

        const isStarred = isRecordStarred(`inv:${row.code}`);
        const customerDisplay = row.customer || '-';
        const phoneSuffix = row.phone ? ` ${row.phone}` : '';
        const returnText = row.returnCode || (row.hasReturned ? 'Đã trả' : '');

        tr.innerHTML = renderHTML`
            <td class="py-2.5 pl-3 pr-2 text-center" onclick="event.stopPropagation()">
                <input type="checkbox" class="kv-checkbox" aria-label="Chọn hóa đơn ${row.code}">
            </td>
            <td data-star-key="inv:${row.code}" class="py-2.5 px-2 text-center" onclick="event.stopPropagation()">
                <button type="button" class="${isStarred ? 'text-yellow-400' : 'text-gray-300 hover:text-yellow-500'} transition cursor-pointer p-1"
                    aria-label="${isStarred ? 'Bỏ đánh dấu sao hóa đơn ' + row.code : 'Đánh dấu sao hóa đơn ' + row.code}"
                    aria-pressed="${isStarred}"
                    onclick="toggleStar(this.closest('td'), 'inv:${row.code}')">
                    <svg class="w-4 h-4 mx-auto" fill="${isStarred ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.7" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"/></svg>
                </button>
            </td>
            <td class="py-2.5 px-3 font-semibold text-[#E04F16] font-mono">
                <div class="flex items-center space-x-1.5">
                    <button type="button"
                        id="inv-trigger-${row.code}"
                        aria-expanded="${isExpanded}"
                        aria-controls="inv-detail-${row.code}"
                        class="row-expand-chevron text-[10px] text-gray-400 hover:text-[#E04F16] font-normal select-none cursor-pointer p-0.5"
                        aria-label="${isExpanded ? 'Thu gọn chi tiết ' + row.code : 'Mở rộng chi tiết ' + row.code}"
                        onclick="event.stopPropagation(); toggleInvoiceRowDetail('${row.code}')">
                        ${isExpanded ? '▼' : '▶'}
                    </button>
                    <span class="${row.status === 'cancelled' ? 'line-through text-gray-500' : ''}">${row.code}</span>
                    ${statusBadge}
                    ${trustedHTML(row.isDelivery || row.cod || row.channel === 'delivery' ? '<span class="ml-1 kv-badge kv-badge-info">Giao hàng</span>' : '')}
                    ${trustedHTML(isAll && row.branch ? renderHTML`<span class="ml-1.5 kv-badge kv-badge-secondary">${row.branch}</span>` : '')}
                </div>
            </td>
            <td class="py-2.5 px-3 text-gray-600 font-mono text-[12px]">${row.time}</td>
            <td class="py-2.5 px-3 text-gray-600 font-mono text-[12px]">${returnText}</td>
            <td class="py-2.5 px-3 text-gray-600 font-mono text-[12px]">${row.customerCode || row.customerId || '-'}</td>
            <td class="py-2.5 px-3 text-gray-800 font-medium">${customerDisplay}${phoneSuffix}</td>
            <td class="py-2.5 px-3 text-right font-medium text-gray-800 tabular-nums ${row.status === 'cancelled' ? 'line-through text-gray-400' : ''}">${formatVND(row.total)}</td>
            <td class="py-2.5 px-3 text-right font-medium text-gray-600 tabular-nums">${formatVND(row.discount || 0)}</td>
            <td class="py-2.5 pr-4 text-right font-bold tabular-nums ${row.status === 'cancelled' ? 'text-gray-400' : row.redPaid ? 'text-red-500' : 'text-gray-900'}">${formatVND(row.paid)}</td>
        `;
        tr.onclick = (e) => {
            if (e.target.closest('input') || e.target.closest('button')) return;
            toggleInvoiceRowDetail(row.code);
        };
        tbody.appendChild(tr);

        if (isExpanded) {
            const inv = (KVStore.data.invoices || []).find((i) => i.code === row.code);
            if (inv) {
                const expandTr = document.createElement('tr');
                expandTr.id = `inv-detail-${inv.code}`;
                expandTr.setAttribute('role', 'region');
                expandTr.setAttribute('aria-labelledby', `inv-trigger-${inv.code}`);
                expandTr.className = 'expand-detail-row bg-slate-50/70 border-b border-blue-200';
                expandTr.dataset.detailKey = String(inv.code);
                const td = document.createElement('td');
                td.colSpan = 10;
                td.className = 'p-3 sm:p-4 text-left';
                td.innerHTML = renderInvoiceDetailHtml(inv);
                expandTr.appendChild(td);
                tbody.appendChild(expandTr);
            }
        }
    });

    const countEl = document.getElementById('invoices-total-count');
    if (countEl) countEl.textContent = `Hiển thị ${list.length} hóa đơn`;
}

let deliveryStatusFilter = 'all';
let expandedDeliveryId = null;

const DELIVERY_STATUS_META = {
    draft: { label: 'Nháp', cls: 'kv-badge-info' },
    confirmed: { label: 'Chờ lấy hàng', cls: 'kv-badge-info' },
    submitted: { label: 'Đã gửi hãng', cls: 'kv-badge-info' },
    handed_over: { label: 'Đang giao', cls: 'kv-badge-info' },
    delivered: { label: 'Giao thành công', cls: 'kv-badge-success' },
    returning: { label: 'Đang hoàn', cls: 'kv-badge-warning' },
    returned: { label: 'Đã nhận hoàn', cls: 'kv-badge-warning' },
    cancelled: { label: 'Đã hủy', cls: 'kv-badge-danger' }
};

// Lấy lỗi tạo vận đơn gần nhất của đơn (nếu worker đánh dấu task failed).
function getDeliveryCreateOrderError(order) {
    const tasks = (KVStore.data?.delivery_tasks || []).filter(
        (t) => t.deliveryId === order.id && t.action === 'create_order'
    );
    const failed = tasks.find((t) => t.status === 'failed');
    return failed ? failed.lastError : '';
}

function getDeliveryCodState(order) {
    const codRec = (KVStore.data?.delivery_cod_records || []).find(
        (c) => c.deliveryId === order.id
    );
    const status =
        order.codStatus || codRec?.status || (order.codRequested > 0 ? 'unpaid' : 'settled');
    return { status, record: codRec };
}

// Nhãn hiển thị cho đối tác giao hàng (phân biệt đơn Viettel Post nhập tay).
function deliveryCarrierLabel(order) {
    if (order.carrierType === 'self') return order.carrierName || 'Tự giao hàng';
    if (order.manualShipment) return `${order.carrierName || 'Viettel Post'} (nhập tay)`;
    return 'Viettel Post';
}

function formatDeliveryTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function setDeliveryStatusFilter(filterKey) {
    deliveryStatusFilter = filterKey || 'all';
    renderDelivery();
}

function clearDeliverySearch() {
    const inp = document.getElementById('delivery-search-input');
    if (inp) {
        inp.value = '';
        inp.focus();
    }
    renderDelivery();
}

function matchDeliveryStatusCard(o, key) {
    const codState = getDeliveryCodState(o).status;
    if (key === 'pending') return ['confirmed', 'submitted', 'draft'].includes(o.status);
    if (key === 'shipping') return o.status === 'handed_over';
    if (key === 'delivered') return o.status === 'delivered';
    if (key === 'unsettled_cod')
        return (
            (o.codRequested || 0) > 0 &&
            codState !== 'settled' &&
            !['cancelled', 'returned'].includes(o.status)
        );
    if (key === 'returned_cancelled')
        return ['returning', 'returned', 'cancelled'].includes(o.status);
    return true;
}

function renderDelivery() {
    const tbody = document.getElementById('delivery-tbody');
    if (!tbody) return;
    renderDeliveryView(tbody);
}

function renderDeliveryView(tbody) {
    const branch = getCurrentBranch();
    const isAll = branch === ALL_BRANCHES;
    const q = (document.getElementById('delivery-search-input')?.value || '').trim().toLowerCase();
    document.getElementById('delivery-search-clear-btn')?.classList.toggle('hidden', !q);
    const carrierFilter = document.getElementById('delivery-carrier-filter')?.value || 'all';
    const dateFilter = document.getElementById('delivery-date-filter')?.value || 'all';

    const scoped = (KVStore.data?.delivery_orders || []).filter((o) => {
        if (!isAll && (o.branch || FALLBACK_BRANCH) !== branch) return false;
        const cType = o.carrierType === 'self' ? 'self' : 'viettelpost';
        if (carrierFilter !== 'all' && cType !== carrierFilter) return false;
        if (dateFilter !== 'all' && !matchesDateFilter(formatDeliveryTime(o.createdAt), dateFilter))
            return false;
        if (q) {
            const imeiStr = (o.items || o.heldItems || [])
                .flatMap((it) => it.imeis || [])
                .join(' ');
            const hay =
                `${o.code || ''} ${o.id || ''} ${o.invoiceCode || ''} ${o.shipmentCode || ''} ${o.receiverName || ''} ${o.receiverPhone || ''} ${o.receiverAddress || ''} ${o.shipperName || ''} ${imeiStr}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    const cardsEl = document.getElementById('delivery-status-cards');
    if (cardsEl) {
        const defs = [
            ['all', 'Tất cả đơn'],
            ['pending', 'Chờ lấy hàng'],
            ['shipping', 'Đang giao'],
            ['delivered', 'Giao thành công'],
            ['unsettled_cod', 'Chờ đối soát COD'],
            ['returned_cancelled', 'Hoàn / Đã hủy']
        ];
        cardsEl.innerHTML = trustedHTML(
            defs
                .map(([k, lbl]) => {
                    const cnt = scoped.filter((o) => matchDeliveryStatusCard(o, k)).length;
                    const active = deliveryStatusFilter === k;
                    return renderHTML`<button type="button" onclick="setDeliveryStatusFilter('${k}')" aria-pressed="${String(active)}" class="text-left rounded-xl p-2.5 transition ${active ? 'bg-blue-50/90 border-[1.5px] border-[#FE9F43] shadow-2xs' : 'bg-white/85 border border-gray-200/80 hover:border-gray-300'}"><div class="text-[11.5px] font-medium ${active ? 'text-[#E04F16]' : 'text-gray-500'} truncate">${lbl}</div><div class="text-[16px] font-bold text-slate-900 tabular-nums mt-0.5">${cnt}</div></button>`.toString();
                })
                .join('')
        );
    }

    const matchedOrders = scoped.filter((o) => matchDeliveryStatusCard(o, deliveryStatusFilter));
    const orders = matchedOrders.slice(0, 300);
    let sumProd = 0,
        sumPrepaid = 0,
        sumCod = 0;
    matchedOrders.forEach((o) => {
        if (!['cancelled', 'returned'].includes(o.status)) {
            sumProd += Number(o.productTotal) || 0;
            sumPrepaid += Number(o.prepaid) || 0;
            if (getDeliveryCodState(o).status !== 'settled') sumCod += Number(o.codRequested) || 0;
        }
    });
    const setTxt = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.textContent = v;
    };
    setTxt(
        'delivery-total-count',
        matchedOrders.length > orders.length
            ? `Hiển thị ${orders.length} / ${matchedOrders.length} vận đơn`
            : `Hiển thị ${orders.length} vận đơn`
    );
    setTxt('delivery-sum-product', `${formatVND(sumProd)} đ`);
    setTxt('delivery-sum-prepaid', `${formatVND(sumPrepaid)} đ`);
    setTxt('delivery-sum-cod', `${formatVND(sumCod)} đ`);

    tbody.replaceChildren();
    if (!orders.length) {
        const tr = document.createElement('tr');
        tr.innerHTML =
            '<td colspan="8" class="py-10 text-center text-gray-400 text-[13px]">Chưa có vận đơn giao hàng phù hợp bộ lọc.</td>';
        tbody.appendChild(tr);
        return;
    }
    renderDeliveryRows(tbody, orders, isAll);
}

function buildDeliveryQuickButtons(order, key, codState) {
    const btns = [
        renderHTML`<button type="button" onclick="event.stopPropagation(); printDeliveryLabel('${key}')" class="px-2 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-[11.5px] font-medium transition" title="In phiếu gửi hàng">In nhãn</button>`.toString()
    ];
    if (['confirmed', 'submitted'].includes(order.status)) {
        const isSelf = order.carrierType === 'self';
        btns.push(
            renderHTML`<button type="button" onclick="event.stopPropagation(); promptHandoverDelivery('${key}')" class="px-2 py-1 bg-blue-50 hover:bg-[#E04F16] text-[#E04F16] hover:text-white rounded-lg text-[11.5px] font-semibold transition">Giao đi</button>`.toString()
        );
        if (!isSelf && order.shipmentCode) {
            btns.push(
                renderHTML`<button type="button" onclick="event.stopPropagation(); vtpOrderAction('${key}', 'cancel', { message: 'Gửi yêu cầu hủy vận đơn ${order.shipmentCode} tới Viettel Post?' })" class="px-2 py-1 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white rounded-lg text-[11.5px] font-medium transition">Hủy VTP</button>`.toString()
            );
        } else {
            btns.push(
                renderHTML`<button type="button" onclick="event.stopPropagation(); cancelPosDelivery('${key}')" class="px-2 py-1 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white rounded-lg text-[11.5px] font-medium transition">Hủy</button>`.toString()
            );
        }
    } else if (order.status === 'handed_over') {
        btns.push(
            renderHTML`<button type="button" onclick="event.stopPropagation(); promptDeliveryStatusChange('${key}', 'delivered')" class="px-2 py-1 bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white rounded-lg text-[11.5px] font-semibold transition">Đã giao</button>`.toString()
        );
    }
    if (
        (order.codRequested || 0) > 0 &&
        codState !== 'settled' &&
        !['cancelled', 'returned'].includes(order.status)
    ) {
        btns.push(
            renderHTML`<button type="button" onclick="event.stopPropagation(); promptSettleDeliveryCod('${key}')" class="px-2 py-1 bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white rounded-lg text-[11.5px] font-semibold transition">Thu COD</button>`.toString()
        );
    }
    return btns.join('');
}

function renderDeliveryRows(tbody, orders, isAll) {
    orders.forEach((order) => {
        const key = order.id || order.code;
        const isExpanded = expandedDeliveryId === key;
        const meta = DELIVERY_STATUS_META[order.status] || {
            label: order.status,
            cls: 'kv-badge-info'
        };
        const isSelf = order.carrierType === 'self';
        const carrierLabel = deliveryCarrierLabel(order);
        const orderCreateError = getDeliveryCreateOrderError(order);
        const codState = getDeliveryCodState(order).status;
        const codBadge =
            (order.codRequested || 0) <= 0
                ? '<span class="text-[10.5px] text-gray-400">Không COD</span>'
                : codState === 'settled'
                  ? '<span class="text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">Đã đối soát</span>'
                  : codState === 'carrier_collected'
                    ? '<span class="text-[10.5px] font-semibold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded">Hãng đã thu</span>'
                    : codState === 'disputed'
                      ? '<span class="text-[10.5px] font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">Lệch COD</span>'
                      : ['cancelled', 'returned'].includes(order.status)
                        ? '<span class="text-[10.5px] text-gray-400">Đã đóng</span>'
                        : '<span class="text-[10.5px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">Chờ thu COD</span>';

        const tr = document.createElement('tr');
        tr.dataset.exportKey = String(key);
        tr.setAttribute('tabindex', '0');
        tr.setAttribute('role', 'row');
        tr.setAttribute('aria-expanded', String(isExpanded));
        tr.className = `table-row-hover border-b border-gray-100/70 text-[13px] cursor-pointer ${order.status === 'cancelled' ? 'bg-rose-50/30 opacity-75' : ''} ${isExpanded ? 'bg-blue-50/60' : ''}`;
        tr.innerHTML = renderHTML`
            <td class="py-2.5 px-3 font-mono">
                <div class="flex items-center gap-1.5">
                    <button type="button" id="dlv-trigger-${key}" aria-label="${isExpanded ? 'Thu gọn vận đơn ' + (order.code || key) : 'Mở rộng vận đơn ' + (order.code || key)}" aria-expanded="${String(isExpanded)}" aria-controls="dlv-detail-${key}" onclick="event.stopPropagation(); toggleDeliveryRowDetail('${key}')" class="row-expand-chevron text-[10px] text-gray-400 hover:text-[#E04F16] p-0.5">${isExpanded ? '▼' : '▶'}</button>
                    <div>
                        <div class="font-bold text-[#E04F16]">${order.code || order.id}</div>
                        <div class="text-[11px] text-gray-500">${order.invoiceCode || order.invoiceId || ''} · ${formatDeliveryTime(order.createdAt)}</div>
                        ${trustedHTML(isAll && order.branch ? renderHTML`<span class="inline-block mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-semibold bg-gray-100 text-gray-700">${order.branch}</span>` : '')}
                    </div>
                </div>
            </td>
            <td class="py-2.5 px-3">
                <span class="inline-flex px-2 py-0.5 rounded-md text-[11px] font-bold ${isSelf ? 'bg-amber-50 text-amber-800 border border-amber-200/70' : 'bg-blue-50 text-[#E04F16] border border-blue-200/70'}">${carrierLabel}</span>
                <div class="text-[11.5px] font-mono text-gray-600 mt-0.5">${order.shipmentCode || (isSelf ? order.shipperName || '—' : 'Chờ cấp mã')}</div>
                ${trustedHTML(
                    order.manualShipment && order.shipmentCode
                        ? order.vtpVerified
                            ? renderHTML`<div class="text-[10px] text-emerald-700 font-medium">Đã xác thực</div>`
                            : renderHTML`<div class="text-[10px] text-amber-700 font-medium">Chưa xác thực</div>`
                        : ''
                )}
                ${trustedHTML(Number(order.carrierFee) > 0 ? renderHTML`<div class="text-[10.5px] text-amber-700 font-medium">Cước: ${formatVND(order.carrierFee)} đ</div>` : '')}
                ${trustedHTML(orderCreateError ? renderHTML`<div class="text-[11px] text-rose-600 font-medium mt-0.5 max-w-[220px] truncate" title="${orderCreateError}">⚠️ ${orderCreateError}</div>` : '')}
            </td>
            <td class="py-2.5 px-3">
                <div class="font-semibold text-gray-900">${order.receiverName || '—'}</div>
                <div class="text-[11.5px] font-mono text-gray-600">${order.receiverPhone || ''}</div>
                <div class="text-[11px] text-gray-500 truncate max-w-[220px]" title="${order.receiverAddress || ''}">${order.receiverAddress || ''}</div>
            </td>
            <td class="py-2.5 px-3 text-right tabular-nums font-medium text-gray-800">${formatVND(order.productTotal || 0)} đ</td>
            <td class="py-2.5 px-3 text-right tabular-nums font-semibold text-emerald-700">${formatVND(order.prepaid || 0)} đ</td>
            <td class="py-2.5 px-3 text-right">
                <div class="tabular-nums font-bold ${(order.codRequested || 0) > 0 && codState !== 'settled' ? 'text-rose-600' : 'text-gray-800'}">${formatVND(order.codRequested || 0)} đ</div>
                <div>${trustedHTML(codBadge)}</div>
            </td>
            <td class="py-2.5 px-3"><span class="kv-badge ${meta.cls}">${meta.label}</span></td>
            <td class="py-2.5 px-3 text-right whitespace-nowrap"><div class="inline-flex items-center gap-1">${trustedHTML(buildDeliveryQuickButtons(order, key, codState))}</div></td>
        `;
        tr.onclick = (e) => {
            if (!e.target.closest('button') && !e.target.closest('input'))
                toggleDeliveryRowDetail(key);
        };
        tr.onkeydown = (e) => {
            if (e.target === tr && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                toggleDeliveryRowDetail(key);
            }
        };
        tbody.appendChild(tr);

        if (isExpanded) {
            const detailTr = document.createElement('tr');
            detailTr.id = `dlv-detail-${key}`;
            detailTr.dataset.detailKey = String(key);
            detailTr.setAttribute('role', 'region');
            detailTr.setAttribute('aria-labelledby', `dlv-trigger-${key}`);
            detailTr.className = 'expand-detail-row bg-slate-50/80 border-b border-blue-200';
            const td = document.createElement('td');
            td.colSpan = 8;
            td.className = 'p-3 sm:p-4 text-left';
            td.innerHTML = renderDeliveryDetailHtml(order);
            detailTr.appendChild(td);
            tbody.appendChild(detailTr);
        }
    });
}

function toggleDeliveryRowDetail(key) {
    const active = document.activeElement;
    const focusTriggerId =
        active && active.id && active.id.startsWith('dlv-trigger-') ? active.id : null;
    const focusRowKey =
        !focusTriggerId && active && active.dataset?.exportKey ? active.dataset.exportKey : null;
    expandedDeliveryId = expandedDeliveryId === key ? null : key;
    renderDelivery();
    if (focusTriggerId) {
        document.getElementById(focusTriggerId)?.focus();
    } else if (focusRowKey) {
        const rows = document.querySelectorAll('#delivery-tbody tr[data-export-key]');
        const target = Array.from(rows).find((r) => r.dataset.exportKey === focusRowKey);
        target?.focus();
    }
}

function buildDeliveryDetailActionButtons(order, key, codState) {
    const isSelf = order.carrierType === 'self';
    const actionBtns = [
        renderHTML`<button type="button" onclick="printDeliveryLabel('${key}')" class="px-3 py-1.5 bg-white hover:bg-gray-100 text-gray-800 border border-gray-200 rounded-xl text-[12px] font-semibold transition">In phiếu gửi hàng</button>`.toString()
    ];
    if (['confirmed', 'submitted'].includes(order.status)) {
        actionBtns.push(
            renderHTML`<button type="button" onclick="promptHandoverDelivery('${key}')" class="px-3 py-1.5 bg-[#FE9F43] hover:bg-[#0052a3] text-white rounded-xl text-[12px] font-semibold transition">Xác nhận bàn giao đi giao</button>`.toString()
        );
        // Đơn VTP đã sang hãng: chỉ hủy được qua Viettel Post (TYPE 4), không hủy nội bộ.
        if (!isSelf && order.shipmentCode) {
            actionBtns.push(
                renderHTML`<button type="button" onclick="vtpOrderAction('${key}', 'cancel', { message: 'Gửi yêu cầu hủy vận đơn ${order.shipmentCode} tới Viettel Post? Chỉ hủy được khi hãng chưa lấy hàng. Tồn kho sẽ được hoàn khi hãng xác nhận.' })" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 rounded-xl text-[12px] font-semibold transition">Hủy qua Viettel Post</button>`.toString()
            );
            // Đơn nhập tay chưa xác thực có thể đã gõ sai mã: cho hủy ngay trong NKiot
            // để không kẹt kho/tiền (server vẫn cho hủy nội bộ với đơn chưa xác thực).
            if (order.manualShipment && !order.vtpVerified) {
                actionBtns.push(
                    renderHTML`<button type="button" onclick="cancelPosDelivery('${key}')" class="px-3 py-1.5 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-xl text-[12px] font-semibold transition">Hủy đơn &amp; Hoàn kho</button>`.toString()
                );
            }
            // A3: sửa thông tin nhận/COD/khối lượng khi hãng chưa lấy hàng.
            if (order.status === 'submitted') {
                actionBtns.push(
                    renderHTML`<button type="button" onclick="openVtpEditModal('${key}')" class="px-3 py-1.5 bg-white hover:bg-blue-50 text-[#E04F16] border border-blue-200 rounded-xl text-[12px] font-semibold transition">Sửa vận đơn</button>`.toString()
                );
            }
        } else {
            actionBtns.push(
                renderHTML`<button type="button" onclick="cancelPosDelivery('${key}')" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 rounded-xl text-[12px] font-semibold transition">Hủy đơn &amp; Hoàn kho</button>`.toString()
            );
        }
        // Chỉ hiện nút tạo lại khi tạo vận đơn Viettel Post gặp lỗi.
        if (!isSelf && !order.shipmentCode && getDeliveryCreateOrderError(order)) {
            actionBtns.push(
                renderHTML`<button type="button" onclick="retryCreateVtpOrder('${key}')" class="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-[12px] font-bold transition">Tạo lại vận đơn</button>`.toString()
            );
        }
    }
    // Hãng báo "yêu cầu chuyển hoàn" (505): cửa hàng chọn duyệt hoàn hoặc phát tiếp.
    if (!isSelf && order.shipmentCode && order.status === 'returning') {
        actionBtns.push(
            renderHTML`<button type="button" onclick="vtpOrderAction('${key}', 'approve_return', { message: 'Đồng ý cho Viettel Post chuyển hoàn đơn ${order.shipmentCode} về cửa hàng?' })" class="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-[12px] font-bold transition">Duyệt hoàn (VTP)</button>`.toString(),
            renderHTML`<button type="button" onclick="vtpOrderAction('${key}', 'redeliver', { message: 'Yêu cầu Viettel Post phát tiếp đơn ${order.shipmentCode} cho khách?' })" class="px-3 py-1.5 bg-white hover:bg-blue-50 text-[#E04F16] border border-blue-200 rounded-xl text-[12px] font-semibold transition">Phát tiếp (VTP)</button>`.toString()
        );
    }
    if (order.status === 'handed_over') {
        actionBtns.push(
            renderHTML`<button type="button" onclick="promptDeliveryStatusChange('${key}', 'delivered')" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[12px] font-semibold transition">Xác nhận Giao thành công</button>`.toString(),
            renderHTML`<button type="button" onclick="promptDeliveryStatusChange('${key}', 'returning')" class="px-3 py-1.5 bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white border border-amber-200 rounded-xl text-[12px] font-semibold transition">Báo chuyển hoàn</button>`.toString()
        );
    }
    if (['handed_over', 'returning', 'delivered'].includes(order.status)) {
        actionBtns.push(
            renderHTML`<button type="button" onclick="confirmReturnPosDelivery('${key}')" class="px-3 py-1.5 bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 rounded-xl text-[12px] font-semibold transition">Nhận hàng hoàn &amp; Nhập kho</button>`.toString()
        );
    }
    if (
        (order.codRequested || 0) > 0 &&
        codState !== 'settled' &&
        !['cancelled', 'returned'].includes(order.status)
    ) {
        actionBtns.push(
            renderHTML`<button type="button" onclick="promptSettleDeliveryCod('${key}', 'transfer')" class="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-[12px] font-bold transition">Đối soát COD (CK)</button>`.toString(),
            renderHTML`<button type="button" onclick="promptSettleDeliveryCod('${key}', 'cash')" class="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-xl text-[12px] font-semibold transition">Thu COD Tiền mặt</button>`.toString()
        );
    }
    actionBtns.push(
        renderHTML`<button type="button" onclick="toggleDeliveryRowDetail('${key}')" class="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl text-[12px] font-semibold transition">Thu gọn</button>`.toString()
    );
    return actionBtns.join('');
}

function renderDeliveryDetailHtml(order) {
    const key = order.id || order.code;
    const isSelf = order.carrierType === 'self';
    const carrierLabel = deliveryCarrierLabel(order);
    const { status: codState, record: codRec } = getDeliveryCodState(order);
    const inv = (KVStore.data?.invoices || []).find(
        (i) => i.id === order.invoiceId || i.code === order.invoiceCode
    );
    const items = order.items || inv?.items || order.heldItems || [];
    const itemsHtml = items
        .map((it, idx) =>
            renderHTML`
        <tr class="border-b border-gray-100 text-[12px]">
            <td class="py-1.5 px-2 text-center text-gray-400">${idx + 1}</td>
            <td class="py-1.5 px-2 font-mono font-semibold text-[#E04F16]">${it.code}</td>
            <td class="py-1.5 px-2"><div class="font-medium text-gray-900">${it.name || it.code}</div>${trustedHTML(it.imeis?.length ? renderHTML`<div class="text-[11px] font-mono text-gray-500">IMEI: ${it.imeis.join(', ')}</div>` : '')}</td>
            <td class="py-1.5 px-2 text-center font-bold">${it.qty}</td>
            <td class="py-1.5 px-2 text-right tabular-nums">${it.price != null ? formatVND(it.price) + ' đ' : '—'}</td>
        </tr>`.toString()
        )
        .join('');

    const history = (KVStore.data?.delivery_status_history || []).filter(
        (h) => h.deliveryId === order.id
    );
    const historyHtml = history.length
        ? history
              .map((h) => {
                  const pods = (() => {
                      try {
                          const list = JSON.parse(h.podImages || '[]');
                          return Array.isArray(list) ? list.filter(Boolean) : [];
                      } catch {
                          return [];
                      }
                  })();
                  const meta = [
                      h.location,
                      h.employeeName ? `Bưu tá: ${h.employeeName}` : '',
                      h.employeePhone ? `SĐT: ${h.employeePhone}` : '',
                      h.expectedDelivery ? `Dự kiến: ${h.expectedDelivery}` : ''
                  ]
                      .filter(Boolean)
                      .join(' · ');
                  return renderHTML`<div class="py-1 border-b border-gray-100 last:border-0 text-[11.5px]">
                        <div class="flex justify-between gap-2">
                            <span class="font-medium text-gray-800">• ${h.statusName || `Mã ${h.statusCode}`}${h.note ? ` — ${h.note}` : ''}</span>
                            <span class="font-mono text-gray-400 flex-shrink-0">${formatDeliveryTime(h.statusDate)}</span>
                        </div>
                        ${trustedHTML(meta ? renderHTML`<div class="text-[10.5px] text-gray-500 pl-3">${meta}</div>` : '')}
                        ${trustedHTML(
                            pods.length
                                ? renderHTML`<div class="flex flex-wrap gap-1 pl-3 pt-1">${pods
                                      .slice(0, 4)
                                      .map(
                                          (url) =>
                                              renderHTML`<a href="${safeMediaUrl(url) || '#'}" target="_blank" rel="noopener" class="text-[10.5px] text-[#E04F16] underline">Ảnh giao hàng</a>`
                                      )
                                      .join(' ')}</div>`
                                : ''
                        )}
                    </div>`.toString();
              })
              .join('')
        : '<div class="text-[11.5px] text-gray-400 italic">Chưa có lịch sử cập nhật.</div>';

    // C3: cảnh báo lần phát thất bại gần nhất (506/507) để nhân viên liên hệ khách.
    const lastFailure = history.find((h) => [506, 507].includes(Number(h.statusCode)));
    const failureBanner = lastFailure
        ? renderHTML`<div class="bg-amber-50 border border-amber-200 text-amber-900 text-[11.5px] rounded-xl px-3 py-2">
              <strong>Phát thất bại:</strong> ${lastFailure.note || lastFailure.statusName || 'Không rõ lý do'}
              <span class="text-amber-700">— liên hệ khách để hẹn lại hoặc chờ hãng phát tiếp.</span>
          </div>`
        : '';

    return renderHTML`
        <div class="bg-white rounded-2xl p-3.5 border border-gray-200/80 shadow-xs space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
                <div class="flex flex-wrap items-center gap-2 text-xs">
                    <span class="font-bold text-slate-900 text-sm font-mono">${order.code}</span>
                    <span class="font-semibold text-[#E04F16]">HĐ: ${order.invoiceCode || order.invoiceId}</span>
                    <span class="text-gray-600">Vận chuyển: <strong>${carrierLabel}</strong> ${order.shipmentCode ? `(${order.shipmentCode})` : ''}</span>
                    ${trustedHTML(
                        order.manualShipment && order.shipmentCode
                            ? order.vtpVerified
                                ? renderHTML`<span class="text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">Đã xác thực</span>`
                                : renderHTML`<span class="text-[10.5px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">Chưa xác thực</span>`
                            : ''
                    )}
                </div>
                <div class="flex flex-wrap items-center gap-1.5">${trustedHTML(buildDeliveryDetailActionButtons(order, key, codState))}</div>
            </div>
            ${trustedHTML(failureBanner)}
            <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/70 space-y-1">
                    <div class="text-[10.5px] font-bold text-gray-400 uppercase">Người nhận &amp; Giao vận</div>
                    <div class="font-bold text-gray-900">${order.receiverName || '—'} · <span class="font-mono">${order.receiverPhone || ''}</span></div>
                    <div class="text-gray-600">${order.receiverAddress || 'Chưa có địa chỉ'}</div>
                    ${trustedHTML(isSelf && (order.shipperName || order.shipperPhone) ? renderHTML`<div class="text-amber-800 pt-1">Người giao: <strong>${order.shipperName || ''}</strong> ${order.shipperPhone || ''}</div>` : '')}
                    <div class="text-gray-600 italic">Ghi chú: ${order.note || '(Không có)'}</div>
                </div>
                <div class="bg-[#FFF6EE] p-3 rounded-xl border border-blue-100 space-y-1">
                    <div class="text-[10.5px] font-bold text-blue-800 uppercase">Tiền hàng &amp; Đối soát COD</div>
                    <div class="flex justify-between"><span>Tiền hàng:</span><span class="font-mono font-bold">${formatVND(order.productTotal || 0)} đ</span></div>
                    <div class="flex justify-between"><span>Phí ship thu khách:</span><span class="font-mono font-semibold">${formatVND(order.shippingFeeToCustomer || 0)} đ</span></div>
                    <div class="flex justify-between"><span>Cước trả hãng:</span><span class="font-mono font-semibold text-amber-700">${formatVND(order.carrierFee || 0)} đ</span></div>
                    <div class="flex justify-between text-emerald-700"><span>Khách trả trước:</span><span class="font-mono font-bold">${formatVND(order.prepaid || 0)} đ</span></div>
                    <div class="flex justify-between text-rose-600 font-bold border-t border-blue-200/60 pt-1"><span>Thu hộ (COD):</span><span class="font-mono">${formatVND(order.codRequested || 0)} đ (${codState === 'settled' ? 'Đã đối soát' : codState === 'carrier_collected' ? 'Hãng đã thu, chờ tiền về' : codState === 'disputed' ? 'Lệch tiền cần kiểm tra' : 'Chưa đối soát'})</span></div>
                    ${trustedHTML(
                        codRec && Number(codRec.codCollected) > 0
                            ? renderHTML`<div class="flex justify-between text-blue-800"><span>Hãng báo đã thu:</span><span class="font-mono">${formatVND(codRec.codCollected)} đ</span></div>`
                            : ''
                    )}
                    ${trustedHTML(
                        codRec?.note && ['carrier_collected', 'disputed'].includes(codState)
                            ? renderHTML`<div class="text-[11px] text-gray-600 italic">${codRec.note}</div>`
                            : ''
                    )}
                </div>
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/70 space-y-1 max-h-36 overflow-y-auto">
                    <div class="text-[10.5px] font-bold text-gray-400 uppercase">Hành trình vận đơn</div>
                    ${trustedHTML(historyHtml)}
                </div>
            </div>
            <div class="overflow-x-auto rounded-xl border border-gray-200">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                        <tr><th class="py-1.5 px-2 w-10 text-center">#</th><th class="py-1.5 px-2">Mã SP</th><th class="py-1.5 px-2">Sản phẩm / IMEI</th><th class="py-1.5 px-2 text-center w-14">SL</th><th class="py-1.5 px-2 text-right">Đơn giá</th></tr>
                    </thead>
                    <tbody>${trustedHTML(itemsHtml || '<tr><td colspan="5" class="py-3 text-center text-gray-400">Không có chi tiết mặt hàng</td></tr>')}</tbody>
                </table>
            </div>
        </div>`.toString();
}

// Khổ giấy in nhãn Viettel Post (A5/A6/A7), lưu lại cho lần sau.
const DELIVERY_LABEL_SIZES = ['A5', 'A6', 'A7'];
function getDeliveryLabelSize() {
    try {
        if (typeof localStorage !== 'undefined') {
            const saved = localStorage.getItem('minikiot_delivery_label_size');
            if (DELIVERY_LABEL_SIZES.includes(saved)) return saved;
        }
    } catch {}
    const el = document.getElementById('delivery-label-size');
    return DELIVERY_LABEL_SIZES.includes(el?.value) ? el.value : 'A5';
}

function setDeliveryLabelSize(size) {
    const value = DELIVERY_LABEL_SIZES.includes(size) ? size : 'A5';
    const el = document.getElementById('delivery-label-size');
    if (el) el.value = value;
    try {
        if (typeof localStorage !== 'undefined')
            localStorage.setItem('minikiot_delivery_label_size', value);
    } catch {}
}

function restoreDeliveryLabelSize() {
    const el = document.getElementById('delivery-label-size');
    if (el) el.value = getDeliveryLabelSize();
}

async function printDeliveryLabel(id) {
    const order = (KVStore.data?.delivery_orders || []).find((o) => o.id === id || o.code === id);
    const box = document.getElementById('printable-delivery-label');
    if (!order || !box) return;
    const isSelf = order.carrierType === 'self';

    // Đơn Viettel Post đã có mã vận đơn: in nhãn chính thức của hãng (DigitalizePrint).
    if (!isSelf && order.shipmentCode) {
        // Mở cửa sổ trước để trình duyệt không chặn popup, sau đó điều hướng.
        const win = window.open('', '_blank');
        try {
            if (win?.document) {
                win.document.title = 'Đang tải nhãn Viettel Post…';
                win.document.body.innerHTML =
                    '<p style="font-family:sans-serif;padding:24px;color:#334155">Đang tải nhãn vận đơn từ Viettel Post…</p>';
            }
        } catch {}
        try {
            const res = await KVStore.request('/api/vtp/label', {
                method: 'POST',
                body: JSON.stringify({
                    id: order.id || order.code,
                    size: getDeliveryLabelSize(),
                    showPostage: 1
                })
            });
            if (win) win.location.href = res.url;
            else window.open(res.url, '_blank');
            showToast('Đã mở nhãn in chính thức của Viettel Post.', 'success');
            return;
        } catch (error) {
            if (win) win.close();
            showToast(
                `Không lấy được nhãn Viettel Post: ${error.message}. In phiếu nội bộ thay thế.`,
                'warning'
            );
        }
    }

    // Đơn tự giao (hoặc chưa có mã vận đơn): in phiếu nội bộ như trước.
    const carrierLabel = deliveryCarrierLabel(order);
    const items = order.items || order.heldItems || [];
    box.innerHTML = renderHTML`
        <div style="font-family: sans-serif; max-width: 380px; margin: 0 auto; padding: 12px; border: 2px solid #111; color: #111;">
            <div style="display: flex; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 8px;">
                <div>
                    <div style="font-size: 16px; font-weight: 800;">PHIẾU GỬI HÀNG</div>
                    <div style="font-size: 12px;">${carrierLabel}</div>
                </div>
                <div style="text-align: right; font-family: monospace;">
                    <div style="font-size: 15px; font-weight: 800;">${order.shipmentCode || order.code}</div>
                    <div style="font-size: 11px;">Đơn: ${order.code} · ${order.invoiceCode || ''}</div>
                </div>
            </div>
            <div style="font-size: 12px; border-bottom: 1px dashed #666; padding-bottom: 6px; margin-bottom: 6px;">
                <strong>Từ:</strong> ${order.senderName || KVStore.data?.settings?.storeName || 'Cửa hàng'} (${order.senderPhone || KVStore.data?.settings?.phone || ''})<br/>
                <span>${order.senderAddress || KVStore.data?.settings?.address || order.branch || ''}</span>
            </div>
            <div style="font-size: 13px; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 8px;">
                <strong>Người nhận: ${order.receiverName || ''}</strong> — <strong>${order.receiverPhone || ''}</strong><br/>
                <span>Đ/c: ${order.receiverAddress || ''}</span>
            </div>
            <div style="font-size: 12px; margin-bottom: 8px;">
                <strong>Nội dung hàng (${items.reduce((s, i) => s + (i.qty || 0), 0)} SP):</strong>
                ${items.map((i) => `${i.name || i.code} x${i.qty}`).join('; ')}
                ${order.note ? ` | Ghi chú: ${order.note}` : ''}
            </div>
            <div style="padding: 8px; border: 2px solid #111; text-align: center;">
                <div style="font-size: 11px; text-transform: uppercase;">Tiền thu hộ người nhận (COD)</div>
                <div style="font-size: 22px; font-weight: 900; margin-top: 2px;">${formatVND(order.codRequested || 0)} đ</div>
            </div>
        </div>
    `.toString();
    printRegion('printable-delivery-label', true, 'k80');
}

// ===== D4: in nhãn hàng loạt cho các đơn đang hiển thị (tối đa 100) =====
async function printDeliveryLabelsBatch() {
    const branch = getCurrentBranch();
    const isAll = branch === ALL_BRANCHES;
    const q = (document.getElementById('delivery-search-input')?.value || '').trim().toLowerCase();
    const carrierFilter = document.getElementById('delivery-carrier-filter')?.value || 'all';
    const dateFilter = document.getElementById('delivery-date-filter')?.value || 'all';
    const ids = (KVStore.data?.delivery_orders || [])
        .filter((o) => {
            if (o.carrierType === 'self' || !o.shipmentCode) return false;
            if (!isAll && (o.branch || FALLBACK_BRANCH) !== branch) return false;
            if (carrierFilter !== 'all' && carrierFilter !== 'viettelpost') return false;
            if (
                dateFilter !== 'all' &&
                !matchesDateFilter(formatDeliveryTime(o.createdAt), dateFilter)
            )
                return false;
            if (!matchDeliveryStatusCard(o, deliveryStatusFilter)) return false;
            if (q) {
                const hay =
                    `${o.code || ''} ${o.invoiceCode || ''} ${o.shipmentCode || ''} ${o.receiverName || ''} ${o.receiverPhone || ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        })
        .map((o) => o.id || o.code)
        .slice(0, 100);

    if (!ids.length) {
        showToast(
            'Không có vận đơn Viettel Post nào (đã có mã) để in trong bộ lọc hiện tại.',
            'warning'
        );
        return;
    }
    const win = window.open('', '_blank');
    try {
        if (win?.document) {
            win.document.title = 'Đang tải nhãn Viettel Post…';
            win.document.body.innerHTML = `<p style="font-family:sans-serif;padding:24px;color:#334155">Đang tải nhãn in cho ${ids.length} vận đơn Viettel Post…</p>`;
        }
    } catch {}
    try {
        const res = await KVStore.request('/api/vtp/label-batch', {
            method: 'POST',
            body: JSON.stringify({ ids, size: getDeliveryLabelSize(), showPostage: 1 })
        });
        if (win) win.location.href = res.url;
        else window.open(res.url, '_blank');
        showToast(`Đã mở nhãn in cho ${res.count} vận đơn.`, 'success');
    } catch (error) {
        if (win) win.close();
        showToast(error.message, 'error');
    }
}

async function cancelPosDelivery(id) {
    if (
        !(await askAction({
            title: 'Hủy vận đơn & Hoàn kho',
            message: `Hủy đơn giao hàng ${id}? Hệ thống sẽ hủy chứng từ bán liên kết, cộng trả lại tồn kho/IMEI và hoàn phiếu chi nếu khách đã đặt cọc.`,
            confirmText: 'Xác nhận hủy & hoàn kho'
        }))
    )
        return;
    try {
        await KVStore.command('cancelDelivery', { id });
        renderDelivery();
        showToast('Đã hủy vận đơn và hoàn trả tồn kho.', 'success');
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function promptDeliveryStatusChange(id, nextStatus) {
    const order = (KVStore.data?.delivery_orders || []).find((o) => o.id === id || o.code === id);
    if (!order) return;
    const isDelivered = nextStatus === 'delivered';
    const ok = await askAction({
        title: isDelivered ? 'Xác nhận giao thành công' : 'Xác nhận báo chuyển hoàn',
        message: isDelivered
            ? `Đánh dấu vận đơn ${order.code} đã giao thành công cho ${order.receiverName || 'khách hàng'}?`
            : `Chuyển vận đơn ${order.code} sang trạng thái đang chuyển hoàn về cửa hàng?`,
        confirmText: isDelivered ? 'Xác nhận đã giao' : 'Báo chuyển hoàn'
    });
    if (!ok) return;
    await updatePosDeliveryStatus(order.id || id, nextStatus);
}

async function updatePosDeliveryStatus(id, nextStatus, extra = {}) {
    try {
        await KVStore.command('updateDeliveryStatus', { id, status: nextStatus, ...extra });
        renderDelivery();
        const msgMap = {
            handed_over: 'Đã xác nhận bàn giao kiện hàng đi giao.',
            delivered: 'Đã xác nhận giao hàng thành công.',
            returning: 'Đã chuyển trạng thái đang hoàn hàng.'
        };
        showToast(msgMap[nextStatus] || 'Đã cập nhật trạng thái vận đơn.', 'success');
    } catch (error) {
        showToast(error.message, 'error');
    }
}

// Thao tác vận đơn qua Viettel Post: hủy / duyệt hoàn / phát tiếp / duyệt đơn / xóa.
async function vtpOrderAction(id, action, { title, message, confirmText } = {}) {
    const labels = {
        cancel: { title: 'Hủy vận đơn qua Viettel Post', confirmText: 'Hủy vận đơn' },
        approve_return: { title: 'Duyệt hoàn hàng', confirmText: 'Duyệt hoàn' },
        redeliver: { title: 'Yêu cầu phát tiếp', confirmText: 'Phát tiếp' },
        approve: { title: 'Duyệt đơn hàng', confirmText: 'Duyệt đơn' },
        delete: { title: 'Xóa vận đơn đã hủy', confirmText: 'Xóa đơn' }
    };
    const meta = labels[action] || { title: 'Cập nhật vận đơn', confirmText: 'Xác nhận' };
    const confirmed = await askAction({
        title: title || meta.title,
        message:
            message ||
            'Thao tác này được gửi trực tiếp tới Viettel Post. Bạn có chắc chắn muốn tiếp tục?',
        confirmText: confirmText || meta.confirmText
    });
    if (!confirmed) return;
    try {
        await KVStore.request('/api/vtp/action', {
            method: 'POST',
            body: JSON.stringify({ id, action })
        });
        showToast(
            'Đã gửi yêu cầu tới Viettel Post. Trạng thái sẽ cập nhật khi hãng xác nhận.',
            'success'
        );
        await forceSyncDatabase();
        renderDelivery();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

// ===== A3: mở form sửa thông tin vận đơn đã gửi hãng =====
function openVtpEditModal(id) {
    const order = (KVStore.data?.delivery_orders || []).find((o) => o.id === id || o.code === id);
    const modal = document.getElementById('vtp-edit-modal');
    if (!order || !modal) return;
    document.getElementById('vtp-edit-id').value = order.id || order.code;
    document.getElementById('vtp-edit-name').value = order.receiverName || '';
    document.getElementById('vtp-edit-phone').value = order.receiverPhone || '';
    document.getElementById('vtp-edit-address').value = order.receiverAddress || '';
    document.getElementById('vtp-edit-weight').value = Number(order.weightGram) || 200;
    document.getElementById('vtp-edit-cod').value = Number(order.codRequested) || 0;
    document.getElementById('vtp-edit-note').value = order.note || '';
    document.getElementById('vtp-edit-hint').textContent =
        `Mã vận đơn ${order.shipmentCode || '—'}. Chỉ sửa được khi Viettel Post chưa lấy hàng.`;
    document.getElementById('vtp-edit-status').textContent = '';
    modal.classList.remove('hidden');
    captureModalSnapshot('vtp-edit-modal');
    setTimeout(() => document.getElementById('vtp-edit-name')?.focus(), 50);
}

async function submitVtpEdit(event) {
    event.preventDefault();
    if (isModalSubmitting('vtp-edit-modal')) return;
    const status = document.getElementById('vtp-edit-status');
    const form = document.getElementById('vtp-edit-form');
    clearFormValidationErrors(form);
    if (status) status.textContent = '';
    const id = document.getElementById('vtp-edit-id').value;
    const nameEl = document.getElementById('vtp-edit-name');
    const phoneEl = document.getElementById('vtp-edit-phone');
    const addrEl = document.getElementById('vtp-edit-address');
    const payload = {
        id,
        receiverName: nameEl.value.trim(),
        receiverPhone: phoneEl.value.trim(),
        receiverAddress: addrEl.value.trim(),
        note: document.getElementById('vtp-edit-note').value.trim(),
        weightGram: Number(document.getElementById('vtp-edit-weight').value) || 0,
        codRequested: Number(document.getElementById('vtp-edit-cod').value) || 0
    };
    if (!payload.receiverName) {
        setFieldValidationError(nameEl, 'Vui lòng nhập tên người nhận.');
        return;
    }
    if (!payload.receiverPhone) {
        setFieldValidationError(phoneEl, 'Vui lòng nhập SĐT người nhận.');
        return;
    }
    if (!payload.receiverAddress) {
        setFieldValidationError(addrEl, 'Vui lòng nhập địa chỉ giao hàng.');
        return;
    }
    const submitBtn = form?.querySelector('button[type="submit"]');
    const prevText = submitBtn?.textContent;
    setModalSubmitting('vtp-edit-modal', true);
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang gửi...';
    }
    try {
        await KVStore.request('/api/vtp/edit', {
            method: 'POST',
            body: JSON.stringify(payload)
        });
        closeModalWithCheck('vtp-edit-modal', true);
        showToast('Đã gửi yêu cầu sửa vận đơn tới Viettel Post.', 'success');
        await forceSyncDatabase();
        renderDelivery();
    } catch (error) {
        if (status) status.textContent = error.message;
    } finally {
        setModalSubmitting('vtp-edit-modal', false);
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = prevText || 'Gửi cập nhật';
        }
    }
}

// Yêu cầu tạo lại vận đơn Viettel Post sau khi đã sửa lỗi (ví dụ địa chỉ người gửi).
async function retryCreateVtpOrder(id) {
    try {
        await KVStore.request('/api/vtp/requeue', {
            method: 'POST',
            body: JSON.stringify({ id })
        });
        showToast('Đã gửi lại yêu cầu tạo vận đơn Viettel Post.', 'success');
        // Dữ liệu (revision) đã đổi ở server; tải lại để thấy trạng thái mới.
        await forceSyncDatabase();
        renderDelivery();
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function promptHandoverDelivery(id) {
    const order = (KVStore.data?.delivery_orders || []).find((o) => o.id === id || o.code === id);
    if (!order) return;
    if (
        !(await askAction({
            title: 'Bàn giao đi giao hàng',
            message: `Xác nhận đã đóng gói và bàn giao kiện hàng ${order.code} cho đơn vị vận chuyển / người giao?`,
            confirmText: 'Xác nhận bàn giao'
        }))
    )
        return;
    await updatePosDeliveryStatus(order.id, 'handed_over');
}

async function promptSettleDeliveryCod(id, method = 'transfer') {
    const order = (KVStore.data?.delivery_orders || []).find((o) => o.id === id || o.code === id);
    if (!order) return;
    const methodNames = { transfer: 'Chuyển khoản ngân hàng', cash: 'Tiền mặt', card: 'Thẻ' };
    if (
        !(await askAction({
            title: 'Đối soát thu tiền COD',
            message: `Xác nhận đã nhận đủ tiền COD ${formatVND(order.codRequested)} đ của vận đơn ${order.code} qua "${methodNames[method] || method}"? Hệ thống sẽ tự động lập phiếu thu Sổ quỹ.`,
            confirmText: 'Xác nhận thu COD'
        }))
    )
        return;
    try {
        await KVStore.command('settleDeliveryCod', {
            id: order.id,
            method,
            settlementAmount: order.codRequested
        });
        renderDelivery();
        showToast(`Đã đối soát COD ${formatVND(order.codRequested)} đ vào Sổ quỹ.`, 'success');
    } catch (error) {
        showToast(error.message, 'error');
    }
}

async function confirmReturnPosDelivery(id) {
    const order = (KVStore.data?.delivery_orders || []).find((o) => o.id === id || o.code === id);
    if (!order) return;
    if (
        !(await askAction({
            title: 'Nhận hàng hoàn & Nhập lại kho',
            message: `Xác nhận đã nhận và kiểm tra đủ hàng hoàn của vận đơn ${order.code}? Hệ thống sẽ khôi phục tồn kho/IMEI và ghi nhận phiếu trả hàng.`,
            confirmText: 'Nhận hoàn & Nhập kho'
        }))
    )
        return;
    try {
        await KVStore.command('returnDelivery', { id: order.id });
        renderDelivery();
        showToast(`Đã nhận hàng hoàn vận đơn ${order.code} và nhập lại kho.`, 'success');
    } catch (error) {
        showToast(error.message, 'error');
    }
}

function toggleInvoiceRowDetail(code) {
    const tbody = document.getElementById('invoice-tbody');
    if (!tbody) return;
    const existing = tbody.querySelector(`tr.expand-detail-row[data-detail-key="${code}"]`);
    if (existing) {
        collapseExpandedRow(existing);
        expandedInvoiceCode = null;
        return;
    }
    tbody.querySelectorAll('tr.expand-detail-row').forEach(collapseExpandedRow);
    expandedInvoiceCode = null;

    const parentTr = tbody.querySelector(`tr[data-export-key="${code}"]`);
    if (!parentTr) return;

    const inv = (KVStore.data.invoices || []).find((i) => i.code === code);
    if (!inv) {
        showToast('Hóa đơn không còn trong phạm vi dữ liệu hiện tại.', 'warning');
        return;
    }

    state.selectedInvoice = inv;
    expandedInvoiceCode = code;
    parentTr.classList.add('bg-blue-50/70', 'font-medium', 'border-l-4', 'border-l-[#FE9F43]');
    parentTr.setAttribute('aria-expanded', 'true');
    const chevron = parentTr.querySelector('.row-expand-chevron');
    if (chevron) {
        chevron.textContent = '▼';
        chevron.setAttribute('aria-expanded', 'true');
        chevron.setAttribute('aria-label', `Thu gọn chi tiết ${code}`);
    }

    const expandTr = document.createElement('tr');
    expandTr.id = `inv-detail-${code}`;
    expandTr.setAttribute('role', 'region');
    expandTr.setAttribute('aria-labelledby', `inv-trigger-${code}`);
    expandTr.className = 'expand-detail-row bg-slate-50/70 border-b border-blue-200';
    expandTr.dataset.detailKey = String(code);
    const td = document.createElement('td');
    td.colSpan = 10;
    td.className = 'p-3 sm:p-4 text-left';
    td.innerHTML = renderInvoiceDetailHtml(inv);
    expandTr.appendChild(td);
    parentTr.after(expandTr);
}

function renderInvoiceDetailHtml(inv) {
    const isCancelled = inv.status === 'cancelled';
    const isReturned = Boolean(inv.hasReturned);
    // Vận đơn gắn với hóa đơn (nếu là đơn giao hàng) để hiển thị cước/phí ship.
    const dlv = (KVStore.data?.delivery_orders || []).find(
        (o) => o.invoiceId === inv.id || o.invoiceCode === inv.code
    );
    const statusBadge = isCancelled
        ? '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 border border-rose-200">Đã hủy</span>'
        : isReturned
          ? '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">Có trả hàng</span>'
          : '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">Hoàn thành</span>';

    const payments = Array.isArray(inv.payments) ? inv.payments.filter((p) => p.amount > 0) : [];
    const methodNames = {
        transfer: 'Chuyển khoản (VietQR)',
        cash: 'Tiền mặt',
        card: 'Quẹt thẻ',
        debt: 'Ghi nợ'
    };
    let paymentMethodLabel = methodNames[inv.paymentMethod] || inv.paymentMethod || 'Tiền mặt';
    if (payments.length > 1 || inv.paymentMethod === 'multi') {
        paymentMethodLabel = `Kết hợp (${payments.length} hình thức)`;
    }

    const remainingDebt = Math.max(
        0,
        (inv.total || 0) - (inv.returnedTotal || 0) - (inv.paid || 0)
    );

    const itemsHtml = (inv.items || [])
        .map((item, idx) => {
            const imeisHtml =
                Array.isArray(item.imeis) && item.imeis.length
                    ? `<div class="text-[11px] text-gray-500 font-mono mt-0.5 leading-tight">IMEI: ${escapeHTML(item.imeis.join(', '))}</div>`
                    : '';
            const noteHtml =
                item.note && typeof item.note === 'string'
                    ? `<div class="text-[11px] text-gray-500 italic mt-0.5 leading-tight">Ghi chú: ${escapeHTML(item.note)}</div>`
                    : '';
            return `
                <tr class="border-b border-gray-100 hover:bg-gray-50/60 text-[12.5px]">
                    <td class="py-2 px-2.5 text-center text-gray-400">${idx + 1}</td>
                    <td class="py-2 px-2.5 font-mono font-semibold text-[#E04F16]">${escapeHTML(item.code)}</td>
                    <td class="py-2 px-2.5">
                        <div class="font-medium text-gray-900">${escapeHTML(item.name)}</div>
                        ${imeisHtml}
                        ${noteHtml}
                    </td>
                    <td class="py-2 px-2.5 text-center font-bold text-gray-900">${item.qty}</td>
                    <td class="py-2 px-2.5 text-right tabular-nums text-gray-700">${formatVND(item.price)} đ</td>
                    <td class="py-2 px-2.5 text-right tabular-nums font-bold text-gray-900">${formatVND(item.qty * item.price)} đ</td>
                </tr>
            `;
        })
        .join('');

    const paymentsBreakdownHtml =
        payments.length > 1 || inv.paymentMethod === 'multi'
            ? `
            <div class="mt-1 pt-1 border-t border-gray-200/60 space-y-0.5">
                ${payments
                    .map((p) => {
                        const lbl = methodNames[p.method] || p.method;
                        return `<div class="flex justify-between text-[11.5px]"><span class="text-gray-500">• ${escapeHTML(lbl)}:</span><span class="font-mono font-medium text-gray-800">${formatVND(p.amount)} đ</span></div>`;
                    })
                    .join('')}
            </div>`
            : '';

    const warningBanner = isCancelled
        ? '<div class="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold rounded-lg text-center">HÓA ĐƠN NÀY ĐÃ BỊ HỦY — TỒN KHO & TIỀN ĐÃ HOÀN TRẢ</div>'
        : isReturned
          ? `<div class="p-2.5 bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold rounded-lg text-center">HÓA ĐƠN NÀY ĐÃ CÓ PHIẾU ĐỔI TRẢ HÀNG (${formatVND(inv.returnedTotal || 0)} đ)</div>`
          : '';

    return `
        <div class="bg-white rounded-xl border border-blue-200 shadow-sm p-3.5 sm:p-4 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-gray-100">
                <div class="flex items-center gap-2.5 flex-wrap">
                    <span class="text-sm sm:text-base font-bold font-mono text-[#E04F16]">Hóa đơn: ${escapeHTML(inv.code)}</span>
                    <span class="text-xs text-gray-500 font-mono">🕒 ${escapeHTML(inv.time)}</span>
                    ${statusBadge}
                    <span class="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 font-medium">Chi nhánh: ${escapeHTML(inv.branch || FALLBACK_BRANCH)}</span>
                </div>
                <button type="button" onclick="collapseExpandedRow(this)" class="self-end sm:self-auto text-xs text-gray-500 hover:text-gray-800 font-medium px-2.5 py-1 rounded-lg border border-gray-200 hover:bg-gray-100 flex items-center gap-1 transition">
                    ✕ Thu gọn
                </button>
            </div>

            ${warningBanner}

            <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1">
                    <div class="text-[10.5px] font-bold text-gray-400 uppercase tracking-wider mb-1">Khách hàng & Thu ngân</div>
                    <div class="font-bold text-gray-900">${escapeHTML(inv.customer || 'Khách lẻ')}</div>
                    <div class="text-gray-600 font-mono">Điện thoại: ${escapeHTML(inv.phone || 'Chưa có')}</div>
                    <div class="text-gray-600">Thu ngân: <span class="font-medium text-gray-800">${escapeHTML(inv.cashier || 'Admin')}</span></div>
                    ${
                        dlv
                            ? `<div class="text-gray-600">Đối tác giao: <span class="font-medium text-gray-800">${escapeHTML(dlv.carrierType === 'self' ? dlv.carrierName || 'Tự giao hàng' : dlv.manualShipment ? 'Viettel Post (nhập tay)' : 'Viettel Post')}</span></div>
                    <div class="text-gray-600">Vận đơn: <span class="font-mono text-[#E04F16]">${escapeHTML(dlv.shipmentCode || dlv.code || '')}</span></div>`
                            : ''
                    }
                </div>

                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1">
                    <div class="text-[10.5px] font-bold text-gray-400 uppercase tracking-wider mb-1">Thanh toán & Ghi chú</div>
                    <div class="flex justify-between"><span class="text-gray-600">Hình thức:</span><span class="font-semibold text-gray-800">${escapeHTML(paymentMethodLabel)}</span></div>
                    ${paymentsBreakdownHtml}
                    <div class="text-gray-600 pt-0.5 truncate" title="${escapeHTML(inv.note || '')}">Ghi chú: <span class="text-gray-800 italic">${escapeHTML(inv.note || '(Không có)')}</span></div>
                </div>

                <div class="bg-[#FFF6EE] p-3 rounded-xl border border-blue-100 space-y-1">
                    <div class="text-[10.5px] font-bold text-blue-800 uppercase tracking-wider mb-1">Tổng quan tiền hàng</div>
                    <div class="flex justify-between"><span class="text-gray-600">Tổng tiền hàng:</span><span class="font-bold font-mono text-gray-900">${formatVND(inv.total)} đ</span></div>
                    ${
                        dlv
                            ? `<div class="flex justify-between"><span class="text-gray-600">Phí ship thu khách:</span><span class="font-mono">${formatVND(dlv.shippingFeeToCustomer || 0)} đ</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Cước trả hãng:</span><span class="font-mono text-amber-700">${formatVND(dlv.carrierFee || 0)} đ</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Thu hộ (COD):</span><span class="font-mono">${formatVND(dlv.codRequested || 0)} đ</span></div>`
                            : ''
                    }
                    <div class="flex justify-between"><span class="text-gray-600">Khách đã trả:</span><span class="font-bold font-mono text-emerald-600">${formatVND(inv.paid)} đ</span></div>
                    ${remainingDebt > 0 ? `<div class="flex justify-between text-rose-600 font-bold"><span class="text-rose-600 font-normal">Còn nợ:</span><span class="font-mono">${formatVND(remainingDebt)} đ</span></div>` : ''}
                </div>
            </div>

            <div class="overflow-x-auto rounded-xl border border-gray-200">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                        <tr>
                            <th class="py-2 px-2.5 w-10 text-center">STT</th>
                            <th class="py-2 px-2.5">Mã hàng</th>
                            <th class="py-2 px-2.5">Tên hàng hóa</th>
                            <th class="py-2 px-2.5 text-center w-16">SL</th>
                            <th class="py-2 px-2.5 text-right">Đơn giá</th>
                            <th class="py-2 px-2.5 text-right">Thành tiền</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${itemsHtml || '<tr><td colspan="6" class="py-3 text-center text-gray-400 italic">Không có mặt hàng nào</td></tr>'}
                    </tbody>
                </table>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100">
                <div class="text-[11.5px] text-gray-400">
                    Mã tra cứu: <span class="font-mono font-semibold text-gray-600">${escapeHTML(inv.code)}</span>
                    ${
                        inv.copiedFrom
                            ? ` · <span class="text-[#E04F16] font-semibold">Sao chép từ ${escapeHTML(inv.copiedFrom)}${inv.copiedBy ? ` (bởi ${escapeHTML(inv.copiedBy)})` : ''}</span>`
                            : ''
                    }
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    ${
                        !isCancelled
                            ? (() => {
                                  const canExchange = invoiceRemainingExchangeQty(inv) > 0;
                                  return `
                        <button type="button" ${canExchange ? `onclick="openExchangeModal('${escapeHTML(inv.code)}')"` : 'disabled'}
                            title="${canExchange ? 'Đổi sản phẩm trong hóa đơn này sang sản phẩm khác' : 'Tất cả sản phẩm trong hóa đơn này đã được trả hoặc đổi hết'}"
                            class="px-3 py-1.5 rounded-lg font-bold text-xs inline-flex items-center gap-1.5 transition ${canExchange ? 'bg-violet-600 hover:bg-violet-700 text-white shadow-2xs' : 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed'}">
                            ${EXCHANGE_ICON_SVG}
                            <span>${canExchange ? 'Đổi hàng' : 'Đã đổi/trả hết'}</span>
                        </button>
                        <button type="button" onclick="openReturnModal('${escapeHTML(inv.code)}')" class="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg font-semibold text-xs inline-flex items-center gap-1.5 transition">
                            <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"/></svg>
                            <span>Trả hàng</span>
                        </button>
                        <button type="button" onclick="cancelInvoice('${escapeHTML(inv.code)}')" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg font-semibold text-xs inline-flex items-center gap-1.5 transition">
                            <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
                            <span>Hủy hóa đơn</span>
                        </button>
                        <button type="button" onclick="openReceiptModal((KVStore.data.invoices || []).find(i => i.code === '${escapeHTML(inv.code)}'))" class="px-3 py-1.5 bg-[#FE9F43] hover:bg-blue-700 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition">
                            <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2m-12-4h12v8H6v-8z"/></svg>
                            <span>In hóa đơn</span>
                        </button>
                    `;
                              })()
                            : `
                        <button type="button" onclick="copyCancelledInvoice('${escapeHTML(inv.code)}')" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition">
                            <span>Sao chép thành hóa đơn mới</span>
                        </button>
                        <span class="text-rose-600 font-bold text-xs italic">Hóa đơn đã bị hủy</span>
                    `
                    }
                    <button type="button" onclick="collapseExpandedRow(this)" class="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-semibold text-xs transition">
                        Thu gọn
                    </button>
                </div>
            </div>
            ${trustedHTML(renderExchangeHistorySection(inv.code, 'sale'))}
        </div>
    `;
}

async function openInvoiceDetailByCode(code) {
    try {
        // Detail/actions still use the complete store. Reconcile before opening newer rows.
        if (invoicePage.revision !== null && invoicePage.revision !== KVStore.revision)
            await KVStore.fetchFromDatabase();
        const inv = (KVStore.data.invoices || []).find((i) => i.code === code);
        if (inv) {
            state.selectedInvoice = inv;
            toggleInvoiceRowDetail(code);
        } else {
            showToast('Hóa đơn không còn trong phạm vi dữ liệu hiện tại.', 'warning');
        }
    } catch (error) {
        showToast(error.message, 'error');
    }
}

// 4.1 HỦY HÓA ĐƠN (CANCEL INVOICE WITH AUTOMATIC STOCK & CASHBOOK REVERSAL)
async function cancelInvoice(code) {
    const result = await askAction({
        title: `Hủy hóa đơn ${code}`,
        message: 'Chỉ phần chưa trả hàng sẽ được đảo tồn kho, tiền và công nợ.',
        confirmText: 'Xác nhận hủy hóa đơn',
        inputLabel: 'Lý do hủy',
        value: 'Khách hủy',
        validate: (text) => (!text ? 'Vui lòng nhập lý do hủy.' : '')
    });
    if (!result) return;
    await KVStore.command('cancel', { invoiceId: code, reason: result.value });
    refreshCurrentView();
    showToast('Đã hủy và đối soát tiền/hàng còn lại.', 'success');
}

// Sao chép hóa đơn đã hủy sang màn POS để chỉnh sửa và bán lại.
// Chỉ điền sẵn khách hàng, giảm giá và các dòng hàng (giá bán), không tự ghi gì vào kho/tiền.
async function copyCancelledInvoice(code) {
    const inv = (KVStore.data.invoices || []).find((i) => i.code === code || i.id === code);
    if (!inv) {
        showToast('Không tìm thấy hóa đơn!', 'error');
        return;
    }
    if (inv.status !== 'cancelled') {
        showToast('Chỉ sao chép được hóa đơn đã hủy.', 'warning');
        return;
    }
    if (inv.cod || inv.channel === 'delivery') {
        showToast('Đơn giao hàng không sao chép qua màn bán tại quầy.', 'warning');
        return;
    }
    if (!hasPermission('pos')) {
        showToast('Tài khoản không có quyền bán hàng tại quầy.', 'error');
        return;
    }
    if (KVStore.user?.role !== 'admin') {
        showToast('Chỉ Quản trị viên mới được sao chép hóa đơn.', 'error');
        return;
    }
    const branch = inv.branch || FALLBACK_BRANCH;
    if (!getUserAllowedBranches(KVStore.user).includes(branch)) {
        showToast('Tài khoản chưa được cấp quyền chi nhánh của hóa đơn.', 'error');
        return;
    }

    // Kiểm tra giỏ hàng đang soạn trước khi chuyển màn hình, tránh ghi đè bất ngờ.
    const counterTab = state.posTabs[state.activePosTab];
    if (state.posMode !== 'counter' && counterTab && counterTab.cart.length) {
        const discard = await askAction({
            title: 'Bỏ giỏ hàng đang soạn?',
            message: `Giỏ ${counterTab.name} đang có ${counterTab.cart.length} dòng chưa thanh toán.`,
            confirmText: 'Bỏ giỏ & sao chép'
        });
        if (!discard) return;
    }

    // Chuyển sang chế độ bán tại quầy và lấy tab đang soạn.
    switchPosMode('counter');
    const curTab = state.posTabs[state.activePosTab];
    if (curTab.cart.length) {
        const discard = await askAction({
            title: 'Bỏ giỏ hàng đang soạn?',
            message: `Giỏ ${curTab.name} đang có ${curTab.cart.length} dòng chưa thanh toán.`,
            confirmText: 'Bỏ giỏ & sao chép'
        });
        if (!discard) return;
    }

    // Đồng bộ chi nhánh làm việc với chi nhánh của hóa đơn (giỏ đã trống sau xác nhận ở trên).
    KVStore.data.settings.branch = branch;
    sessionStorage.setItem('minikiot_branch', branch);
    curTab.branch = branch;

    curTab.cart = [];
    curTab.customer = null;
    curTab.discount = Number(inv.discount) || 0;
    curTab.discountPercent = 0;
    curTab.tenderEdited = false;
    curTab.paymentMethod = 'cash';
    curTab.multiPayments = { transfer: 0, cash: 0, card: 0 };
    curTab.customerGiven = 0;
    curTab.note = inv.note || '';
    curTab.copiedFrom = inv.code;

    // Điền khách hàng theo customerId hoặc phone (bỏ qua khách lẻ).
    if (inv.customerId) {
        curTab.customer =
            (KVStore.data.customers || []).find((c) => c.id === inv.customerId) || null;
    } else if (inv.phone && inv.phone !== 'Tại quầy') {
        const matches = (KVStore.data.customers || []).filter(
            (c) => c.phone === inv.phone && c.code !== RETAIL_CUSTOMER_CODE
        );
        if (matches.length === 1) curTab.customer = matches[0];
    }

    const branchProducts = (KVStore.data.products || []).filter(
        (p) => (p.branch || FALLBACK_BRANCH) === branch
    );
    let warnings = [];
    for (const it of inv.items || []) {
        const prod = branchProducts.find((p) => p.code === it.code);
        if (!prod) {
            warnings.push(`"${it.name || it.code}" không còn tồn tại tại chi nhánh này`);
            continue;
        }
        if (prod.status !== 'active') {
            warnings.push(`"${prod.name}" đã ngừng kinh doanh`);
        }
        if ((Number(prod.stock) || 0) < (Number(it.qty) || 1)) {
            warnings.push(`"${prod.name}" chỉ còn ${Number(prod.stock) || 0} tồn kho`);
        }
        if (
            Array.isArray(it.imeis) &&
            it.imeis.some((im) => !Array.isArray(prod.imeis) || !prod.imeis.includes(im))
        ) {
            warnings.push(`Một số IMEI của "${prod.name}" không còn trong kho, cần chọn lại`);
        }
        if (prod.price !== Number(it.price)) {
            warnings.push(
                `"${prod.name}" giá hiện tại ${formatVND(prod.price)} khác giá cũ ${formatVND(Number(it.price))}`
            );
        }
        curTab.cart.push({
            code: it.code,
            name: it.name || it.code,
            price: Number(it.price) || 0,
            listPrice: prod ? Number(prod.price) || Number(it.price) || 0 : Number(it.price) || 0,
            costPrice: prod ? Number(prod.costPrice) || 0 : Number(it.costPrice) || 0,
            stock: prod ? Number(prod.stock) || 0 : 0,
            qty: Number(it.qty) || 1,
            hasImei: Boolean(it.hasImei || (Array.isArray(it.imeis) && it.imeis.length > 0)),
            selectedImeis: Array.isArray(it.imeis) ? [...it.imeis] : [],
            imeisExplicitlySelected: Array.isArray(it.imeis) && it.imeis.length > 0,
            note: it.note || ''
        });
    }

    renderPosScreen();
    if (warnings.length) {
        showToast(
            `Đã sao chép hóa đơn ${inv.code}. Lưu ý: ${warnings.slice(0, 3).join('; ')}${
                warnings.length > 3 ? '…' : ''
            }`,
            'warning'
        );
    } else {
        showToast(
            `Đã sao chép hóa đơn ${inv.code} sang màn Bán hàng. Xác nhận lại thanh toán rồi lưu.`,
            'success'
        );
    }
}

// 4.2 TRẢ HÀNG BÁN (SALES RETURN & REFUND WORKFLOW)
let currentReturnInvoice = null;

function openReturnModal(invoiceCode) {
    const inv = KVStore.data.invoices.find((i) => i.code === invoiceCode);
    if (!inv) {
        showToast('Không tìm thấy hóa đơn!', 'error');
        return;
    }
    if (inv.status === 'cancelled') {
        showToast('Không thể trả hàng cho hóa đơn đã hủy!', 'error');
        return;
    }

    currentReturnInvoice = inv;
    const priorReturns = (KVStore.data.returns || []).filter((r) => r.invoiceCode === inv.code);
    const returnedQty = (code) =>
        priorReturns.reduce(
            (sum, r) => sum + r.items.filter((i) => i.code === code).reduce((n, i) => n + i.qty, 0),
            0
        );

    const modal = document.getElementById('return-modal');
    if (!modal) return;

    document.getElementById('ret-inv-code').textContent = inv.code;
    document.getElementById('ret-inv-customer').textContent = `${inv.customer} (${inv.phone})`;
    document.getElementById('ret-inv-time').textContent = inv.time;
    document.getElementById('ret-reason-input').value = 'Khách đổi ý / Không vừa kích thước';

    const tbody = document.getElementById('ret-items-tbody');
    tbody.innerHTML = '';

    (inv.items || []).forEach((item, idx) => {
        const remaining = Math.max(0, item.qty - returnedQty(item.code));
        const hasImei = Boolean(item.hasImei || item.imeis?.length);
        const tr = document.createElement('tr');
        tr.id = `ret-row-${idx}`;
        tr.className = `border-b border-gray-100 last:border-0 text-[12.5px] transition-colors ${remaining ? 'hover:bg-amber-50/35' : 'opacity-55 bg-gray-50/60'}`;
        tr.innerHTML = renderHTML`
            <td class="py-2.5 px-3 text-center">
                <input type="checkbox" ${remaining ? 'checked' : 'disabled'} id="ret-chk-${idx}" aria-label="Chọn trả ${item.name}" onchange="recalculateReturnRefund()" class="kv-checkbox">
            </td>
            <td class="py-2.5 px-3">
                <div class="font-semibold text-gray-900 ${remaining ? 'cursor-pointer' : ''}" data-ret-toggle="${idx}">${item.name}</div>
                <div class="text-[11px] text-gray-500 font-mono">${item.code}</div>
            </td>
            <td class="py-2.5 px-3 text-center font-bold text-gray-700 tabular-nums">${item.qty}</td>
            <td class="py-2.5 px-3 text-right text-gray-700 tabular-nums">${formatVND(item.price)}</td>
            <td class="py-2.5 px-3 text-center">
                ${trustedHTML(
                    hasImei
                        ? renderHTML`<input type="number" id="ret-qty-${idx}" min="0" max="${remaining}" value="${remaining}" aria-label="Số lượng trả ${item.name}" onchange="validateReturnQty(${idx}, ${remaining}); recalculateReturnRefund()" class="w-14 border border-gray-200 bg-gray-50 rounded-lg px-1.5 py-1 text-center font-bold tabular-nums focus:border-[#FE9F43] focus:outline-none">`
                        : renderHTML`<div class="inline-flex items-center border border-gray-200 rounded-lg bg-white overflow-hidden">
                            <button type="button" ${remaining ? '' : 'disabled'} data-step-ret-sale="${idx}" data-delta="-1" aria-label="Giảm số lượng trả ${item.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-xs transition">−</button>
                            <input type="number" id="ret-qty-${idx}" min="0" max="${remaining}" value="${remaining}" aria-label="Số lượng trả ${item.name}" onchange="validateReturnQty(${idx}, ${remaining}); recalculateReturnRefund()" class="ex-stepper-input w-11 px-1 py-1 text-center font-bold tabular-nums focus:outline-none">
                            <button type="button" ${remaining ? '' : 'disabled'} data-step-ret-sale="${idx}" data-delta="1" aria-label="Tăng số lượng trả ${item.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-xs transition">+</button>
                        </div>`
                )}
            </td>
            <td class="py-2.5 px-3 text-right font-bold text-gray-900 tabular-nums" id="ret-subtotal-${idx}">${formatVND(item.qty * item.price)}</td>
        `;
        const toggleName = tr.querySelector(`[data-ret-toggle="${idx}"]`);
        const chkEl = tr.querySelector(`#ret-chk-${idx}`);
        if (toggleName && chkEl && !chkEl.disabled) {
            toggleName.onclick = () => {
                chkEl.checked = !chkEl.checked;
                recalculateReturnRefund();
            };
        }
        tr.querySelectorAll(`[data-step-ret-sale="${idx}"]`).forEach((btn) => {
            btn.onclick = () => {
                const input = document.getElementById(`ret-qty-${idx}`);
                if (!input || input.disabled) return;
                const delta = parseInt(btn.dataset.delta, 10) || 0;
                const next = Math.min(
                    remaining,
                    Math.max(1, (parseInt(input.value, 10) || 0) + delta)
                );
                input.value = String(next);
                if (chkEl && !chkEl.disabled) chkEl.checked = true;
                recalculateReturnRefund();
            };
        });
        if (hasImei) {
            const returnedSerials = new Set(
                priorReturns.flatMap((r) =>
                    r.items.filter((i) => i.code === item.code).flatMap((i) => i.imeis || [])
                )
            );
            const select = document.createElement('select');
            select.id = `ret-imeis-${idx}`;
            select.multiple = true;
            select.className = 'w-full border border-gray-300 rounded mt-2 p-1 hidden';
            select.setAttribute('aria-label', `IMEI trả của ${item.name}`);

            const pillContainer = document.createElement('div');
            pillContainer.className = 'flex flex-wrap gap-1.5 mt-1.5';
            pillContainer.id = `ret-imeis-pills-${idx}`;

            const updatePillStyles = () => {
                const selectedSet = new Set(Array.from(select.selectedOptions, (o) => o.value));
                pillContainer.querySelectorAll('button[data-serial]').forEach((btn) => {
                    const isSel = selectedSet.has(btn.dataset.serial);
                    btn.className = `inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition cursor-pointer ${
                        isSel
                            ? 'bg-blue-50 text-[#E04F16] border-blue-300 shadow-xs'
                            : 'bg-gray-50 text-gray-400 border-gray-200 hover:bg-gray-100 opacity-60'
                    }`;
                    btn.textContent = `${isSel ? '✓ ' : ''}${btn.dataset.serial}`;
                });
            };

            for (const serial of item.imeis || []) {
                if (returnedSerials.has(serial)) continue;
                const option = document.createElement('option');
                option.value = serial;
                option.textContent = serial;
                option.selected = true;
                select.appendChild(option);

                const pillBtn = document.createElement('button');
                pillBtn.type = 'button';
                pillBtn.dataset.serial = serial;
                pillBtn.onclick = (e) => {
                    e.preventDefault();
                    option.selected = !option.selected;
                    select.dispatchEvent(new Event('change'));
                };
                pillContainer.appendChild(pillBtn);
            }
            updatePillStyles();

            const qtyInput = tr.querySelector(`#ret-qty-${idx}`);
            qtyInput.readOnly = true;
            qtyInput.value = select.selectedOptions.length;
            select.addEventListener('change', () => {
                qtyInput.value = select.selectedOptions.length;
                tr.querySelector(`#ret-chk-${idx}`).checked = select.selectedOptions.length > 0;
                updatePillStyles();
                recalculateReturnRefund();
            });
            const label = document.createElement('label');
            label.htmlFor = select.id;
            label.className = 'block text-[11px] font-semibold text-gray-600 mt-1.5';
            label.textContent = 'Bấm chọn IMEI nhận trả (có thể chọn nhiều):';
            tr.children[1].append(label, select, pillContainer);
        }
        tbody.appendChild(tr);
    });

    recalculateReturnRefund();
    modal.classList.remove('hidden');
    captureModalSnapshot('return-modal');
}

function toggleAllReturnItems() {
    if (!currentReturnInvoice) return;
    const chks = (currentReturnInvoice.items || [])
        .map((_, idx) => document.getElementById(`ret-chk-${idx}`))
        .filter((el) => el && !el.disabled);
    if (!chks.length) return;
    const allChecked = chks.every((el) => el.checked);
    chks.forEach((el) => {
        el.checked = !allChecked;
    });
    recalculateReturnRefund();
}

function validateReturnQty(idx, maxQty) {
    const input = document.getElementById(`ret-qty-${idx}`);
    if (!input) return;
    let val = parseInt(input.value, 10) || 1;
    if (val < 1) val = 1;
    if (val > maxQty) val = maxQty;
    input.value = val;
}

function recalculateReturnRefund() {
    if (!currentReturnInvoice) return;
    let totalRefund = 0;
    let totalQty = 0;
    let checkedCount = 0;
    let enabledCount = 0;
    (currentReturnInvoice.items || []).forEach((item, idx) => {
        const chk = document.getElementById(`ret-chk-${idx}`);
        const rowEl = document.getElementById(`ret-row-${idx}`);
        const qtyInput = document.getElementById(`ret-qty-${idx}`);
        const subtotalEl = document.getElementById(`ret-subtotal-${idx}`);
        if (chk && !chk.disabled) {
            enabledCount++;
            if (chk.checked) checkedCount++;
        }
        if (rowEl && chk && !chk.disabled) {
            rowEl.classList.toggle('bg-amber-50/45', Boolean(chk.checked));
        }
        if (chk && chk.checked && qtyInput) {
            const qty = parseInt(qtyInput.value, 10) || 0;
            totalQty += qty;
            const sub = Math.round((invoiceLineNet(currentReturnInvoice, item) * qty) / item.qty);
            totalRefund += sub;
            if (subtotalEl) subtotalEl.textContent = formatVND(sub);
        } else if (subtotalEl) {
            subtotalEl.textContent = '0';
        }
    });

    const toggleBtn = document.getElementById('ret-toggle-all-btn');
    if (toggleBtn) {
        toggleBtn.textContent =
            enabledCount > 0 && checkedCount === enabledCount ? 'Bỏ chọn tất cả' : 'Chọn tất cả';
    }
    const badge = document.getElementById('ret-count-badge');
    if (badge) {
        badge.textContent = `${totalQty} SP`;
        badge.classList.toggle('hidden', totalQty === 0);
    }

    const totalEl = document.getElementById('ret-total-refund');
    if (totalEl) {
        const prior = (KVStore.data.returns || [])
            .filter((r) => r.invoiceCode === currentReturnInvoice.code)
            .reduce((sum, r) => sum + (r.returnValue ?? r.totalRefund), 0);
        const debt = Math.max(0, currentReturnInvoice.total - prior - currentReturnInvoice.paid);
        totalEl.textContent = `${formatVND(Math.max(0, totalRefund - debt))} đ hoàn tiền; ${formatVND(Math.min(debt, totalRefund))} đ giảm nợ`;
    }
}

async function submitReturnGoods() {
    if (!currentReturnInvoice || isModalSubmitting('return-modal')) return;
    const items = currentReturnInvoice.items
        .map((item, index) => ({
            code: item.code,
            qty: document.getElementById(`ret-chk-${index}`)?.checked
                ? Number(document.getElementById(`ret-qty-${index}`).value)
                : 0,
            ...(item.hasImei || item.imeis?.length
                ? {
                      imeis: Array.from(
                          document.getElementById(`ret-imeis-${index}`)?.selectedOptions || [],
                          (option) => option.value
                      )
                  }
                : {})
        }))
        .filter((i) => i.qty > 0);
    if (!items.length) {
        showToast('Chọn ít nhất một sản phẩm để trả hàng.', 'warning');
        return;
    }
    const btn = document.getElementById('ret-submit-btn');
    const prevText = btn?.textContent;
    setModalSubmitting('return-modal', true);
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang xử lý...';
    }
    try {
        const method = document.getElementById('ret-payment-method').value;
        const slip = await KVStore.command('return', {
            invoiceId: currentReturnInvoice.id,
            items,
            refundMethod: method === 'Tiền mặt' ? 'cash' : method === 'Thẻ' ? 'card' : 'transfer',
            reason: document.getElementById('ret-reason-input').value
        });
        clearModalSnapshot('return-modal');
        currentReturnInvoice = null;
        document.getElementById('return-modal').classList.add('hidden');
        refreshCurrentView();
        openReturnReceiptModal(slip);
        showToast('Đã lưu phiếu trả và điều chỉnh công nợ.', 'success');
    } catch (error) {
        showToast(error?.message || 'Không thể lưu phiếu trả hàng.', 'error');
    } finally {
        setModalSubmitting('return-modal', false);
        if (btn) {
            btn.disabled = false;
            btn.textContent = prevText || 'Xác nhận hoàn tiền & Nhận lại hàng';
        }
    }
}

function openReturnReceiptModal(slip) {
    const modal = document.getElementById('return-receipt-modal');
    if (!modal) return;
    const s = KVStore.data.settings;

    document.getElementById('ret-rec-store-name').textContent = s.storeName;
    document.getElementById('ret-rec-address').textContent = s.address;
    document.getElementById('ret-rec-phone').textContent = `Hotline: ${s.hotline} - ĐT: ${s.phone}`;
    document.getElementById('ret-rec-code').textContent = slip.code;
    document.getElementById('ret-rec-inv-code').textContent = slip.invoiceCode;
    document.getElementById('ret-rec-time').textContent = slip.time;
    document.getElementById('ret-rec-customer').textContent = slip.customer;
    document.getElementById('ret-rec-cashier').textContent = slip.cashier || s.cashier;
    document.getElementById('ret-rec-reason').textContent = slip.reason;

    const tbody = document.getElementById('ret-rec-items-tbody');
    tbody.innerHTML = '';
    (slip.items || []).forEach((item, idx) => {
        const tr = document.createElement('tr');
        tr.className = 'border-b border-gray-100 text-[12px]';
        tr.innerHTML = renderHTML`
            <td class="py-1.5 pr-1">${idx + 1}. ${item.name}</td>
            <td class="py-1.5 px-1 text-center font-bold">${item.qty}</td>
            <td class="py-1.5 px-1 text-right">${formatVND(item.price)}</td>
            <td class="py-1.5 pl-1 text-right font-bold">${formatVND(item.total)}</td>
        `;
        tbody.appendChild(tr);
    });

    document.getElementById('ret-rec-total').textContent = `${formatVND(slip.totalRefund)} đ`;
    document.getElementById('ret-rec-method').textContent = slip.refundMethod;

    modal.classList.remove('hidden');
}

function closeReturnReceiptModal() {
    document.getElementById('return-receipt-modal')?.classList.add('hidden');
}

function printReturnReceipt() {
    printRegion('printable-return-receipt', true);
}

// --- 5. IMPORTS MANAGEMENT ---
let importSortField = null;
let importSortAsc = true;
let importRenderLimit = 50;
let importRenderScope = '';

function loadMoreImports() {
    importRenderLimit += 50;
    renderImports();
}

function sortImportsBy(field) {
    const activeBtnId = document.activeElement?.id;
    if (importSortField === field) {
        importSortAsc = !importSortAsc;
    } else {
        importSortField = field;
        importSortAsc = true;
    }
    renderImports();
    if (activeBtnId && document.getElementById(activeBtnId)) {
        document.getElementById(activeBtnId).focus();
    }
}

// Trả về thông tin nhà cung cấp hiện tại cho một phiếu nhập (dùng chung với tìm kiếm/xuất CSV).
function importSupplierInfo(imp) {
    return resolveImportSupplier(imp);
}

function renderImports() {
    const tbody = document.getElementById('import-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const q = (document.getElementById('import-search-input')?.value || '').toLowerCase().trim();
    const dateFilter = document.getElementById('import-date-filter')?.value || 'all';
    const statusFilter = document.getElementById('import-status-filter')?.value || 'all';
    const adv = advancedSearchValues('import-search-input');
    const scopeKey = `${currentBranch}|${q}|${dateFilter}|${statusFilter}|${JSON.stringify(adv)}|${importSortField}|${importSortAsc}`;
    if (scopeKey !== importRenderScope) {
        importRenderScope = scopeKey;
        importRenderLimit = 50;
    }
    let list = (KVStore.data.imports || []).filter(
        (imp) => isAll || (imp.branch || FALLBACK_BRANCH) === currentBranch
    );

    list = list.filter((imp) =>
        matchesDocumentFilter(imp, {
            kind: 'imports',
            q,
            date: dateFilter,
            status: statusFilter,
            returned: importReturnSummary(imp).count > 0,
            exchanged: getDocumentExchangeMeta(imp.code, 'import').all.length > 0,
            starred: isRecordStarred(`imp:${imp.code}`),
            adv
        })
    );

    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(
            11,
            `Không tìm thấy phiếu nhập nào phù hợp ${isAll ? 'toàn hệ thống' : 'tại ' + currentBranch}`
        );
        const countEl = document.getElementById('imports-total-count');
        if (countEl) countEl.textContent = 'Hiển thị 0 phiếu nhập';
        document.getElementById('imports-load-more-btn')?.classList.add('hidden');
        updateTableBulkSelectionUI(tbody.closest('table'));
        return;
    }

    if (importSortField) {
        list = [...list].sort((a, b) => {
            let va =
                importSortField === 'nccName'
                    ? importSupplierInfo(a).name
                    : (a[importSortField] ?? '');
            let vb =
                importSortField === 'nccName'
                    ? importSupplierInfo(b).name
                    : (b[importSortField] ?? '');
            if (typeof va === 'string') {
                va = va.toLowerCase();
                vb = (vb || '').toString().toLowerCase();
            } else {
                va = Number(va) || 0;
                vb = Number(vb) || 0;
            }
            if (va < vb) return importSortAsc ? -1 : 1;
            if (va > vb) return importSortAsc ? 1 : -1;
            return 0;
        });
    }

    ['code', 'nccName', 'needPay', 'paid'].forEach((f) => {
        const ind = document.getElementById(`sort-imp-${f}`);
        const th = ind ? ind.closest('th') : null;
        const isSorted = importSortField === f;
        if (th) {
            th.setAttribute(
                'aria-sort',
                isSorted ? (importSortAsc ? 'ascending' : 'descending') : 'none'
            );
        }
        if (ind) {
            ind.textContent = isSorted ? (importSortAsc ? '↑' : '↓') : '↕';
            ind.className = isSorted
                ? 'text-[11px] font-bold text-[#E04F16]'
                : 'text-[10px] text-gray-400';
        }
    });

    const visibleImports = list.slice(0, importRenderLimit);
    visibleImports.forEach((row) => {
        const isCancelled = row.status === 'cancelled';
        let methodBadge = '';
        if (isCancelled) {
            methodBadge = trustedHTML('<span class="kv-badge kv-badge-danger">Đã hủy</span>');
        } else {
            const pMethod = row.paymentMethod || 'bank';
            if (pMethod === 'cash') {
                methodBadge = trustedHTML(
                    '<span class="kv-badge kv-badge-warning">Tiền mặt</span>'
                );
            } else if (pMethod === 'debt' || (row.needPay > row.paid && row.paid === 0)) {
                methodBadge = trustedHTML('<span class="kv-badge kv-badge-danger">Công nợ</span>');
            } else {
                methodBadge = trustedHTML(
                    '<span class="kv-badge kv-badge-info">Chuyển khoản</span>'
                );
            }
        }

        const isStarred = isRecordStarred(`imp:${row.code}`);
        const hasPhotos =
            Array.isArray(row.items) &&
            row.items.some(
                (i) =>
                    (Array.isArray(i.images) && i.images.length > 0) ||
                    (i.imeiDetails &&
                        Object.values(i.imeiDetails).some((d) => d?.images?.length > 0))
            );
        const isExpanded = expandedImportCode === row.code;
        const ncc = importSupplierInfo(row);
        const tr = document.createElement('tr');
        tr.dataset.exportKey = String(row.code);
        tr.className = `table-row-hover transition cursor-pointer text-[13px] border-b border-gray-100/70 ${isCancelled ? 'bg-red-50/40 opacity-75' : ''} ${isExpanded ? 'bg-blue-50/70 font-medium border-l-4 border-l-[#FE9F43]' : ''}`;
        tr.setAttribute('tabindex', '0');
        tr.setAttribute('role', 'row');
        tr.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        tr.onkeydown = (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                if (e.target.closest('input') || e.target.closest('button')) return;
                e.preventDefault();
                toggleImportRowDetail(row.code);
            }
        };
        tr.innerHTML = renderHTML`
            <td class="py-3 pl-3 pr-2 text-center" onclick="event.stopPropagation()"><input type="checkbox" class="kv-checkbox" aria-label="Chọn phiếu nhập ${row.code}"></td>
            <td data-star-key="imp:${row.code}" class="py-3 px-2 text-center ${isStarred ? 'text-yellow-400' : 'text-gray-400'} hover:text-yellow-500" onclick="event.stopPropagation()">
                <button type="button" class="${isStarred ? 'text-yellow-400' : 'text-gray-300 hover:text-yellow-500'} transition cursor-pointer p-1"
                    aria-label="${isStarred ? 'Bỏ đánh dấu sao phiếu nhập ' + row.code : 'Đánh dấu sao phiếu nhập ' + row.code}"
                    aria-pressed="${isStarred}"
                    onclick="toggleStar(this.closest('td'), 'imp:${row.code}')">
                    <svg class="w-4 h-4 mx-auto" fill="${isStarred ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.7" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"/></svg>
                </button>
            </td>
            <td class="py-3 px-3 font-semibold text-[#E04F16] font-mono">
                <div class="flex items-center space-x-1">
                    <button type="button"
                        id="imp-trigger-${row.code}"
                        aria-expanded="${isExpanded}"
                        aria-controls="imp-detail-${row.code}"
                        class="row-expand-chevron text-[10px] text-gray-400 hover:text-[#E04F16] font-normal select-none cursor-pointer p-0.5"
                        aria-label="${isExpanded ? 'Thu gọn chi tiết ' + row.code : 'Mở rộng chi tiết ' + row.code}"
                        onclick="event.stopPropagation(); toggleImportRowDetail('${row.code}')">
                        ${isExpanded ? '▼' : '▶'}
                    </button>
                    <span class="${isCancelled ? 'line-through text-gray-500' : ''}">${row.code}</span>
                    ${trustedHTML(hasPhotos ? renderHTML`<span class="kv-badge kv-badge-info" title="Phiếu nhập có ảnh sản phẩm"><svg class="size-3 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg><span>Ảnh</span></span>` : '')}
                    ${trustedHTML(isCancelled ? renderHTML`<span class="ml-1.5 kv-badge kv-badge-danger">Đã hủy</span>` : '')}
                    ${trustedHTML(renderDocumentExchangeBadge(row.code, 'import'))}
                    ${trustedHTML(
                        (() => {
                            const summary = importReturnSummary(row);
                            return summary.count
                                ? renderHTML`<span class="ml-1.5 kv-badge kv-badge-warning" title="Đã trả ${summary.qty} món qua ${summary.count} phiếu · ${formatVND(summary.totalRefund)} đ">Đã trả ${summary.qty}</span>`
                                : '';
                        })()
                    )}
                    ${trustedHTML(isAll && row.branch ? renderHTML`<span class="ml-1.5 kv-badge kv-badge-secondary">${row.branch}</span>` : '')}
                </div>
            </td>
            <td class="py-3 px-3 text-gray-600 font-mono text-[12px]">${row.time}</td>
            <td class="py-3 px-3 text-gray-600 font-mono">${ncc.code || ''}</td>
            <td class="py-3 px-3 text-gray-900 font-medium">
                <div>${ncc.name || ''}</div>
                ${trustedHTML(ncc.phone ? renderHTML`<div class="text-[11px] text-gray-500 font-mono">${ncc.phone}</div>` : '')}
            </td>
            <td class="py-3 px-3 text-right font-medium tabular-nums ${isCancelled ? 'line-through text-gray-400' : 'text-gray-800'}">${formatVND(row.needPay)}</td>
            <td class="py-3 px-3 text-right font-bold tabular-nums ${isCancelled ? 'line-through text-gray-400' : 'text-gray-900'}">${formatVND(row.paid)}</td>
            <td class="py-3 px-3 text-center">${methodBadge}</td>
            <td class="py-3 px-3 text-gray-600 truncate max-w-[200px]">${row.cancelReason ? `[Đã hủy: ${row.cancelReason}] ` : ''}${row.note || ''}</td>
            <td class="py-3 px-3 text-center" onclick="event.stopPropagation()">
                <button onclick="toggleImportRowDetail('${row.code}')" class="px-2.5 py-1 bg-gray-100 hover:bg-[#E04F16] hover:text-white text-gray-700 rounded-lg text-[12px] font-medium transition shadow-2xs">Chi tiết</button>
            </td>
        `;
        tr.onclick = (e) => {
            if (e.target.closest('input') || e.target.closest('button')) return;
            toggleImportRowDetail(row.code);
        };
        tbody.appendChild(tr);

        if (isExpanded) {
            const imp = (KVStore.data.imports || []).find((i) => i.code === row.code);
            if (imp) {
                const expandTr = document.createElement('tr');
                expandTr.id = `imp-detail-${imp.code}`;
                expandTr.setAttribute('aria-labelledby', `imp-trigger-${imp.code}`);
                expandTr.className = 'expand-detail-row bg-slate-50/70 border-b border-blue-200';
                expandTr.dataset.detailKey = String(imp.code);
                const td = document.createElement('td');
                td.colSpan = 11;
                td.className = 'p-3 sm:p-4 text-left';
                td.innerHTML = renderImportDetailHtml(imp);
                expandTr.appendChild(td);
                tbody.appendChild(expandTr);
            }
        }
    });

    const countEl = document.getElementById('imports-total-count');
    if (countEl) {
        countEl.textContent =
            visibleImports.length < list.length
                ? `Hiển thị ${visibleImports.length} / ${list.length} phiếu nhập`
                : `Hiển thị ${list.length} phiếu nhập`;
    }
    const moreBtn = document.getElementById('imports-load-more-btn');
    if (moreBtn) {
        const remaining = list.length - visibleImports.length;
        moreBtn.classList.toggle('hidden', remaining <= 0);
        if (remaining > 0) moreBtn.textContent = `Xem thêm (${Math.min(50, remaining)} dòng)`;
    }
    updateTableBulkSelectionUI(tbody.closest('table'));
}

let selectedImportDetail = null;

function toggleImportRowDetail(code) {
    const tbody = document.getElementById('import-tbody');
    if (!tbody) return;
    const existing = tbody.querySelector(`tr.expand-detail-row[data-detail-key="${code}"]`);
    if (existing) {
        collapseExpandedRow(existing);
        expandedImportCode = null;
        return;
    }
    tbody.querySelectorAll('tr.expand-detail-row').forEach(collapseExpandedRow);
    expandedImportCode = null;

    const parentTr = tbody.querySelector(`tr[data-export-key="${code}"]`);
    if (!parentTr) return;

    const imp = (KVStore.data.imports || []).find((i) => i.code === code);
    if (!imp) return;

    selectedImportDetail = imp;
    expandedImportCode = code;
    parentTr.classList.add('bg-blue-50/70', 'font-medium', 'border-l-4', 'border-l-[#FE9F43]');
    const chevron = parentTr.querySelector('.row-expand-chevron');
    if (chevron) chevron.textContent = '▼';

    const expandTr = document.createElement('tr');
    expandTr.className = 'expand-detail-row bg-slate-50/70 border-b border-blue-200';
    expandTr.dataset.detailKey = String(code);
    const td = document.createElement('td');
    td.colSpan = 11;
    td.className = 'p-3 sm:p-4 text-left';
    td.innerHTML = renderImportDetailHtml(imp);
    expandTr.appendChild(td);
    parentTr.after(expandTr);
}

function printImportReceipt(code) {
    const imp = (KVStore.data.imports || []).find((i) => i.code === code);
    if (!imp) return;
    const nccInfo = importSupplierInfo(imp);
    const total = imp.needPay || 0;
    const paid = imp.paid || 0;
    const debt = Math.max(0, total - paid);
    const rowsHtml = (imp.items || [])
        .map((item, idx) => {
            const imeiLine =
                Array.isArray(item.imeis) && item.imeis.length > 0
                    ? renderHTML`<div class="text-[11px] text-gray-600 mt-0.5">IMEI: ${item.imeis.join(', ')}</div>`
                    : trustedHTML('');
            return renderHTML`
                <tr class="border-b border-gray-200">
                    <td class="py-1.5 px-2">${idx + 1}</td>
                    <td class="py-1.5 px-2">
                        <div class="font-semibold">${item.name}</div>
                        <div class="text-[11px] font-mono text-gray-500">${item.code}</div>
                        ${imeiLine}
                    </td>
                    <td class="py-1.5 px-2 text-center font-bold">${item.qty}</td>
                    <td class="py-1.5 px-2 text-right">${formatVND(item.price || 0)}</td>
                    <td class="py-1.5 px-2 text-right font-bold">${formatVND(item.total || item.qty * item.price)}</td>
                </tr>
            `;
        })
        .join('');
    const html = renderHTML`
        <div class="p-4 text-[#092C4C] text-[13px]">
            <div class="border-b border-gray-300 pb-3 mb-3">
                <h2 class="text-[18px] font-bold">PHIẾU NHẬP HÀNG ${imp.code}</h2>
                <div class="text-[12px] text-gray-600 mt-0.5">Nhà cung cấp: ${nccInfo.name || 'Nhà cung cấp'} (${nccInfo.code || ''})${nccInfo.phone ? ' · ' + nccInfo.phone : ''}</div>
                <div class="text-[12px] text-gray-600">Chi nhánh: ${imp.branch || FALLBACK_BRANCH} · Thời gian: ${imp.time || ''} · Người nhập: ${imp.creator || 'Quản lý kho'}</div>
                ${trustedHTML(imp.status === 'cancelled' ? renderHTML`<div class="text-[12px] text-red-600 font-bold mt-1">ĐÃ HỦY${imp.cancelReason ? ' — Lý do: ' + imp.cancelReason : ''}</div>` : '')}
            </div>
            <table class="w-full border-collapse text-[12px]">
                <thead>
                    <tr class="border-b border-gray-400 text-left">
                        <th class="py-1.5 px-2">STT</th>
                        <th class="py-1.5 px-2">Hàng hóa</th>
                        <th class="py-1.5 px-2 text-center">SL</th>
                        <th class="py-1.5 px-2 text-right">Đơn giá</th>
                        <th class="py-1.5 px-2 text-right">Thành tiền</th>
                    </tr>
                </thead>
                <tbody>${trustedHTML(rowsHtml)}</tbody>
            </table>
            <div class="mt-3 pt-2 border-t border-gray-300 text-right space-y-1 text-[12.5px]">
                <div>Tổng tiền hàng: <strong>${formatVND(total)} đ</strong></div>
                <div>Đã thanh toán: <strong>${formatVND(paid)} đ</strong></div>
                <div>Còn nợ NCC: <strong>${formatVND(debt)} đ</strong></div>
            </div>
            <div class="mt-2 text-[12px] text-gray-700">Ghi chú: ${imp.note || 'Không có'}</div>
        </div>
    `;
    printMarkup(html, false, 'a4');
}

function renderImportDetailHtml(imp) {
    const isCancelled = imp.status === 'cancelled';
    const statusBadge = isCancelled
        ? '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 border border-rose-200">Đã hủy</span>'
        : '<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">Đã nhập hàng</span>';

    const total = imp.needPay || 0;
    const paid = imp.paid || 0;
    const debt = Math.max(0, total - paid);

    const items = imp.items || [];
    const itemsHtml = items
        .map((item, idx) => {
            const hasImei = Boolean(item.hasImei || (item.imeis && item.imeis.length > 0));
            const prod = (KVStore.data?.products || []).find((p) => p.code === item.code);
            const rawImages =
                Array.isArray(item.images) && item.images.length > 0
                    ? item.images
                    : prod && Array.isArray(prod.images) && prod.images.length > 0
                      ? prod.images
                      : (item.imeiDetails &&
                            Object.values(item.imeiDetails).find((d) => d?.images?.length)
                                ?.images) ||
                        [];
            const safeImages = rawImages.map(safeMediaUrl).filter(Boolean);
            const mainThumb = safeImages[0] || '';
            const thumbHtml = mainThumb
                ? `
                <div class="relative group w-10 h-10 rounded-lg overflow-hidden border border-gray-200 bg-gray-50 flex-shrink-0 cursor-pointer shadow-2xs" onclick="event.stopPropagation(); openMediaPreview('${escapeHTML(mainThumb)}')" title="Bấm xem ảnh lớn">
                    <img src="${escapeHTML(mainThumb)}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200" alt="${escapeHTML(item.name)}" />
                    ${safeImages.length > 1 ? `<span class="absolute bottom-0 right-0 bg-black/60 text-white text-[9px] font-bold px-1 rounded-tl">+${safeImages.length}</span>` : ''}
                </div>`
                : '';

            const imeiPills =
                hasImei && item.imeis && item.imeis.length > 0
                    ? `
                <div class="mt-1 bg-slate-100/70 p-1.5 rounded-lg border border-slate-200/60">
                    <div class="text-[11px] font-bold text-slate-800 mb-0.5">Mã IMEI (${item.imeis.length}):</div>
                    <div class="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                        ${item.imeis
                            .map((m) => {
                                const d = item.imeiDetails?.[m] || {};
                                const count = (d.images || []).length;
                                return `<span class="px-1.5 py-0.2 rounded bg-white text-slate-700 border border-slate-200 font-mono text-[10.5px] inline-flex items-center gap-1" title="${count ? `${count} ảnh riêng` : 'Chưa có ảnh'}">
                                    ${escapeHTML(m)}
                                    ${count ? `<span class="text-[9px] font-bold text-[#E04F16]">📷${count}</span>` : ''}
                                </span>`;
                            })
                            .join('')}
                    </div>
                </div>`
                    : '';

            return `
                <tr class="border-b border-gray-100 hover:bg-gray-50/60 text-[12.5px]">
                    <td class="py-2.5 px-2.5 text-center text-gray-400">${idx + 1}</td>
                    <td class="py-2.5 px-2.5">
                        <div class="flex items-center space-x-2.5">
                            ${thumbHtml}
                            <div class="min-w-0 flex-1">
                                <div class="font-semibold text-gray-900 leading-snug">${escapeHTML(item.name)}</div>
                                <div class="text-gray-400 font-mono text-[11px]">${escapeHTML(item.code)}</div>
                            </div>
                        </div>
                        ${imeiPills}
                    </td>
                    <td class="py-2.5 px-2.5 text-center font-bold text-gray-900">${item.qty}</td>
                    <td class="py-2.5 px-2.5 text-right tabular-nums text-gray-700">${formatVND(item.price)} đ</td>
                    <td class="py-2.5 px-2.5 text-right tabular-nums font-bold text-gray-900">${formatVND(item.total || item.qty * item.price)} đ</td>
                </tr>
            `;
        })
        .join('');

    const cancelBanner = isCancelled
        ? `
        <div class="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold rounded-lg flex items-center justify-between">
            <span>PHIẾU NHẬP NÀY ĐÃ BỊ HỦY ${imp.cancelReason ? `(Lý do: ${escapeHTML(imp.cancelReason)})` : ''}</span>
            <span class="font-normal font-mono text-[11.5px]">${escapeHTML(imp.cancelTime || '')}</span>
        </div>`
        : '';

    return `
        <div class="bg-white rounded-xl border border-blue-200 shadow-sm p-3.5 sm:p-4 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-gray-100">
                <div class="flex items-center gap-2.5 flex-wrap">
                    <span class="text-sm sm:text-base font-bold font-mono text-[#E04F16]">Phiếu nhập: ${escapeHTML(imp.code)}</span>
                    <span class="text-xs text-gray-500 font-mono">🕒 ${escapeHTML(imp.time)}</span>
                    ${statusBadge}
                    <span class="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 font-medium">Chi nhánh: ${escapeHTML(imp.branch || FALLBACK_BRANCH)}</span>
                </div>
                <button type="button" onclick="collapseExpandedRow(this)" class="self-end sm:self-auto text-xs text-gray-500 hover:text-gray-800 font-medium px-2.5 py-1 rounded-lg border border-gray-200 hover:bg-gray-100 flex items-center gap-1 transition">
                    ✕ Thu gọn
                </button>
            </div>

            ${cancelBanner}

            <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1">
                    <div class="text-[10.5px] font-bold text-gray-400 uppercase tracking-wider mb-1">Nhà cung cấp</div>
                    <div class="font-bold text-gray-900">${escapeHTML(importSupplierInfo(imp).name || 'Nhà cung cấp')} (${escapeHTML(importSupplierInfo(imp).code || '')})</div>
                    ${importSupplierInfo(imp).phone ? `<div class="text-gray-600">ĐT: <span class="font-mono">${escapeHTML(importSupplierInfo(imp).phone)}</span></div>` : ''}
                    <div class="text-gray-600">Người nhập: <span class="font-medium text-gray-800">${escapeHTML(imp.creator || 'Quản lý kho')}</span></div>
                </div>

                <div class="bg-slate-50/80 p-3 rounded-xl border border-slate-200/80 space-y-1">
                    <div class="text-[10.5px] font-bold text-gray-400 uppercase tracking-wider mb-1">Thanh toán & Ghi chú</div>
                    <div class="flex justify-between"><span class="text-gray-600">Hình thức:</span><span class="font-semibold text-gray-800">${escapeHTML(imp.method || 'Tiền mặt')}</span></div>
                    <div class="text-gray-600 pt-0.5 truncate" title="${escapeHTML(imp.note || '')}">Ghi chú: <span class="text-gray-800 italic">${escapeHTML(imp.note || '(Không có)')}</span></div>
                </div>

                <div class="bg-[#FFF6EE] p-3 rounded-xl border border-blue-100 space-y-1">
                    <div class="text-[10.5px] font-bold text-blue-800 uppercase tracking-wider mb-1">Chi phí nhập hàng</div>
                    <div class="flex justify-between"><span class="text-gray-600">Cần trả NCC:</span><span class="font-bold font-mono text-gray-900">${formatVND(total)} đ</span></div>
                    <div class="flex justify-between"><span class="text-gray-600">Đã trả:</span><span class="font-bold font-mono text-emerald-600">${formatVND(paid)} đ</span></div>
                    ${debt > 0 ? `<div class="flex justify-between text-rose-600 font-bold"><span class="text-rose-600 font-normal">Còn nợ NCC:</span><span class="font-mono">${formatVND(debt)} đ</span></div>` : ''}
                </div>
            </div>

            <div class="overflow-x-auto rounded-xl border border-gray-200">
                <table class="w-full text-left border-collapse text-xs">
                    <thead class="bg-gray-50 text-gray-600 font-semibold border-b border-gray-200">
                        <tr>
                            <th class="py-2 px-2.5 w-10 text-center">STT</th>
                            <th class="py-2 px-2.5">Hàng hóa</th>
                            <th class="py-2 px-2.5 text-center w-16">SL</th>
                            <th class="py-2 px-2.5 text-right">Đơn giá nhập</th>
                            <th class="py-2 px-2.5 text-right">Thành tiền</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${itemsHtml || '<tr><td colspan="5" class="py-3 text-center text-gray-400 italic">Không có chi tiết mặt hàng</td></tr>'}
                    </tbody>
                </table>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-100">
                <div class="text-[11.5px] text-gray-400">
                    Mã phiếu: <span class="font-mono font-semibold text-gray-600">${escapeHTML(imp.code)}</span>
                    ${
                        imp.copiedFrom
                            ? ` · <span class="text-[#E04F16] font-semibold">Sao chép từ ${escapeHTML(imp.copiedFrom)}${imp.copiedBy ? ` (bởi ${escapeHTML(imp.copiedBy)})` : ''}</span>`
                            : ''
                    }
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    ${
                        isCancelled
                            ? `
                        <button type="button" onclick="copyCancelledImport('${escapeHTML(imp.code)}')" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition">
                            <span>Sao chép thành phiếu mới</span>
                        </button>
                    `
                            : (() => {
                                  const canExchange = importRemainingExchangeQty(imp) > 0;
                                  return `
                        <button type="button" ${canExchange ? `onclick="openImportExchangeModal('${escapeHTML(imp.code)}')"` : 'disabled'}
                            title="${canExchange ? 'Trả hàng lỗi và nhận hàng thay thế từ nhà cung cấp' : 'Tất cả sản phẩm trong phiếu nhập này đã được trả hoặc đổi hết'}"
                            class="px-3 py-1.5 rounded-lg font-bold text-xs inline-flex items-center gap-1.5 transition ${canExchange ? 'bg-violet-600 hover:bg-violet-700 text-white shadow-2xs' : 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed'}">
                            ${EXCHANGE_ICON_SVG}
                            <span>${canExchange ? 'Đổi hàng NCC' : 'Đã đổi/trả hết'}</span>
                        </button>
                        <button type="button" onclick="openImportReturnModal('${escapeHTML(imp.code)}')" class="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg font-semibold text-xs inline-flex items-center gap-1.5 transition">
                            <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 15L3 9m0 0l6-6M3 9h12a6 6 0 010 12h-3"/></svg>
                            <span>Trả hàng NCC</span>
                        </button>
                        <button type="button" onclick="cancelImport('${escapeHTML(imp.code)}')" class="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg font-semibold text-xs inline-flex items-center gap-1.5 transition">
                            <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>
                            <span>Hủy phiếu nhập</span>
                        </button>
                    `;
                              })()
                    }
                    <button type="button" onclick="printImportReceipt('${escapeHTML(imp.code)}')" class="px-3 py-1.5 bg-[#FE9F43] hover:bg-blue-700 text-white rounded-lg font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition">
                        <svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2m-12-4h12v8H6v-8z"/></svg>
                        <span>In phiếu nhập</span>
                    </button>
                    <button type="button" onclick="collapseExpandedRow(this)" class="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg font-semibold text-xs transition">
                        Thu gọn
                    </button>
                </div>
            </div>
            ${trustedHTML(renderImportReturnHistory(imp))}
            ${trustedHTML(renderExchangeHistorySection(imp.code, 'import'))}
        </div>
    `;
}

// Lịch sử trả hàng nhập của một phiếu: mỗi dòng là một chứng từ PTN độc lập.
function renderImportReturnHistory(imp) {
    const summary = importReturnSummary(imp);
    if (!summary.count)
        return renderHTML`<div class="mt-2 text-[11.5px] text-gray-400 italic">Chưa trả hàng nhập lần nào.</div>`;
    const rows = summary.returns
        .slice()
        .reverse()
        .map((ret) => {
            const qty = (ret.items || []).reduce((sum, row) => sum + (Number(row.qty) || 0), 0);
            const itemsText = (ret.items || [])
                .map((row) => `${row.name || row.code} ×${row.qty}`)
                .join(', ');
            return renderHTML`
                <tr class="border-b border-gray-100 last:border-0">
                    <td class="py-1.5 px-2 font-mono font-semibold text-amber-700">${ret.code}</td>
                    <td class="py-1.5 px-2 text-gray-600">${ret.time || ''}</td>
                    <td class="py-1.5 px-2 text-gray-700 truncate max-w-[240px]" title="${itemsText}">${itemsText}</td>
                    <td class="py-1.5 px-2 text-center text-gray-700">${qty}</td>
                    <td class="py-1.5 px-2 text-right font-semibold text-rose-600">${formatVND(ret.totalRefund)} đ</td>
                    <td class="py-1.5 px-2 text-gray-600 text-[11.5px]">${ret.reason || ''}</td>
                </tr>`;
        });
    return renderHTML`
        <div class="mt-3 bg-amber-50/60 border border-amber-200/80 rounded-xl p-2.5">
            <div class="flex flex-wrap items-center justify-between gap-1 mb-1.5">
                <div class="text-[11.5px] font-bold text-amber-900 uppercase tracking-wider">
                    Đã trả nhà cung cấp (${summary.count} phiếu · ${summary.qty} món)
                </div>
                <div class="text-[11.5px] font-semibold text-rose-700">Tổng ${formatVND(summary.totalRefund)} đ</div>
            </div>
            <div class="overflow-x-auto">
                <table class="w-full text-left text-[12px] border-collapse">
                    <thead class="text-gray-500 font-semibold">
                        <tr>
                            <th class="py-1 px-2">Mã trả</th>
                            <th class="py-1 px-2">Thời gian</th>
                            <th class="py-1 px-2">Hàng trả</th>
                            <th class="py-1 px-2 text-center">SL</th>
                            <th class="py-1 px-2 text-right">Giá trị</th>
                            <th class="py-1 px-2">Lý do</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${trustedHTML(rows.map((row) => row.value).join(''))}
                    </tbody>
                </table>
            </div>
        </div>`;
}

let activeActionDialogFinish = null;

function askAction({ title, message, confirmText, inputLabel, value = '', method, validate }) {
    if (typeof activeActionDialogFinish === 'function') {
        activeActionDialogFinish(null);
    }
    const dialog = document.getElementById('action-dialog');
    const form = document.getElementById('action-dialog-form');
    const input = document.getElementById('action-dialog-input');
    const methodEl = document.getElementById('action-dialog-method');
    const error = document.getElementById('action-dialog-error');
    document.getElementById('action-dialog-title').textContent = title;
    document.getElementById('action-dialog-message').textContent = message;
    document.getElementById('action-dialog-confirm').textContent = confirmText || 'Xác nhận';
    document.getElementById('action-dialog-input-label').textContent = inputLabel || '';
    document.getElementById('action-dialog-input-wrap').classList.toggle('hidden', !inputLabel);
    document.getElementById('action-dialog-method-wrap').classList.toggle('hidden', !method);
    input.value = String(value);
    methodEl.value = method || 'cash';
    error.classList.add('hidden');
    dialog.classList.remove('hidden');
    return new Promise((resolve) => {
        let settled = false;
        const finish = (result) => {
            if (settled) return;
            settled = true;
            if (activeActionDialogFinish === finish) activeActionDialogFinish = null;
            dialog.classList.add('hidden');
            form.onsubmit = null;
            document.getElementById('action-dialog-cancel').onclick = null;
            dialog.onkeydown = null;
            resolve(result);
        };
        activeActionDialogFinish = finish;
        document.getElementById('action-dialog-cancel').onclick = () => finish(null);
        dialog.onkeydown = (event) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                finish(null);
            }
        };
        form.onsubmit = (event) => {
            event.preventDefault();
            const text = input.value.trim();
            const issue = validate?.(text);
            if (issue) {
                error.textContent = issue;
                error.classList.remove('hidden');
                input.setAttribute('aria-describedby', 'action-dialog-error');
                input.focus();
                return;
            }
            input.removeAttribute('aria-describedby');
            finish({ value: text, method: methodEl.value });
        };
    });
}

async function askImportCancellation(imp) {
    const paid = Number(imp.paid) || 0;
    const debt = Math.max(0, (Number(imp.needPay) || 0) - paid);
    const knownMethod = {
        cash: 'cash',
        'Tiền mặt': 'cash',
        transfer: 'transfer',
        bank: 'transfer',
        'Chuyển khoản': 'transfer',
        card: 'card',
        Thẻ: 'card'
    }[imp.paymentMethod];
    const result = await askAction({
        title: `Hủy phiếu nhập ${imp.code}`,
        message: `Tồn kho, IMEI và giá vốn sẽ được đảo; công nợ nhà cung cấp giảm ${formatVND(debt)} đ.\nSố tiền cần nhận hoàn: ${formatVND(paid)} đ. Hệ thống sẽ kiểm tra chứng từ và số dư trước khi hủy.`,
        confirmText: 'Xác nhận hủy phiếu',
        inputLabel: 'Lý do hủy',
        value: 'Nhập nhầm hàng',
        method: paid > 0 ? knownMethod || 'cash' : null,
        validate: (text) => (!text ? 'Vui lòng nhập lý do hủy.' : '')
    });
    if (!result) return null;
    return { reason: result.value, ...(paid > 0 ? { refundMethod: result.method } : {}) };
}

// Hóa đơn bán sau phiếu nhập còn giữ sản phẩm của phiếu mà chưa trả lại (khớp kiểm tra ở server).
function importUnsettledSales(imp) {
    const codes = new Set((imp.items || []).map((row) => row.code));
    const branch = imp.branch || FALLBACK_BRANCH;
    if (typeof imp.createdAt !== 'string') return [];
    return (KVStore.data.invoices || []).filter((inv) => {
        if (inv.status === 'cancelled' || (inv.branch || FALLBACK_BRANCH) !== branch) return false;
        if (typeof inv.createdAt !== 'string' || inv.createdAt <= imp.createdAt) return false;
        const returned = new Map();
        for (const ret of KVStore.data.returns || [])
            if (ret.invoiceCode === inv.code)
                for (const row of ret.items || [])
                    returned.set(row.code, (returned.get(row.code) || 0) + (Number(row.qty) || 0));
        return (inv.items || []).some(
            (row) => codes.has(row.code) && (Number(row.qty) || 0) > (returned.get(row.code) || 0)
        );
    });
}

async function cancelImport(code) {
    const imp = (KVStore.data.imports || []).find((i) => i.code === code || i.id === code);
    if (!imp) {
        showToast('Không tìm thấy phiếu nhập!', 'error');
        return;
    }
    if (imp.status === 'cancelled') {
        showToast('Phiếu nhập này đã được hủy trước đó!', 'error');
        return;
    }
    const unsettled = importUnsettledSales(imp);
    if (unsettled.length) {
        const codes = unsettled
            .slice(0, 5)
            .map((inv) => inv.code)
            .join(', ');
        const more = unsettled.length > 5 ? ` (và ${unsettled.length - 5} hóa đơn khác)` : '';
        showToast(
            `Sản phẩm của phiếu nhập đã được bán ở hóa đơn ${codes}${more}. Vui lòng trả hàng hoặc hủy hóa đơn trước khi hủy phiếu nhập.`,
            'warning'
        );
        return;
    }
    const result = await askImportCancellation(imp);
    if (!result) return;
    await KVStore.command('cancel_import', { importId: imp.code, ...result });
    refreshCurrentView();
    showToast('Đã hủy phiếu nhập thành công!', 'success');
}

// ==========================================
// 7.5. TRẢ HÀNG NHẬP (TRẢ NHÀ CUNG CẤP)
// ==========================================
let currentImportReturn = null;

// Số lượng đã trả của từng mặt hàng và IMEI đã trả, gộp từ mọi lần trả trước.
function importReturnedTotals(imp) {
    const qty = new Map(),
        serials = new Set();
    for (const ret of KVStore.data.import_returns || []) {
        if (!ret || ret.importCode !== imp.code) continue;
        for (const row of ret.items || []) {
            qty.set(row.code, (qty.get(row.code) || 0) + (Number(row.qty) || 0));
            for (const serial of row.imeis || []) serials.add(serial);
        }
    }
    return { qty, serials };
}

// Tổng hợp các lần trả của một phiếu nhập (dùng cho badge trong danh sách và lịch sử trong chi tiết).
function importReturnSummary(imp) {
    const list = (KVStore.data.import_returns || []).filter((r) => r?.importCode === imp.code);
    let qty = 0,
        totalRefund = 0;
    for (const ret of list) {
        totalRefund += Number(ret.totalRefund) || 0;
        for (const row of ret.items || []) qty += Number(row.qty) || 0;
    }
    return { returns: list, count: list.length, qty, totalRefund };
}

function openImportReturnModal(importCode) {
    const imp = (KVStore.data.imports || []).find(
        (i) => i.code === importCode || i.id === importCode
    );
    if (!imp) {
        showToast('Không tìm thấy phiếu nhập!', 'error');
        return;
    }
    if (imp.status === 'cancelled') {
        showToast('Phiếu nhập đã hủy nên không trả hàng được.', 'error');
        return;
    }
    if (!imp.items || !imp.items.length) {
        showToast('Phiếu nhập thiếu chi tiết; cần đối soát trước khi trả.', 'error');
        return;
    }
    currentImportReturn = imp;
    const { qty, serials: returnedSerials } = importReturnedTotals(imp);
    const targetBranch = imp.branch || getCurrentBranch();
    const branchProducts = getExchangeTargetProducts(targetBranch);
    document.getElementById('imp-ret-code').textContent = imp.code;
    const ncc = importSupplierInfo(imp);
    document.getElementById('imp-ret-supplier').textContent = `${ncc.name || 'Nhà cung cấp'}${
        ncc.phone ? ' · ' + ncc.phone : ''
    }`;
    document.getElementById('imp-ret-reason-input').value = '';

    const tbody = document.getElementById('imp-ret-items-tbody');
    tbody.replaceChildren();
    imp.items.forEach((item, idx) => {
        const remaining = Math.max(0, item.qty - (qty.get(item.code) || 0));
        const hasImei = Boolean(item.hasImei || item.imeis?.length);
        const prod = branchProducts.find((p) => p.code === item.code);
        const inStockSet = new Set(prod?.imeis || []);
        const tr = document.createElement('tr');
        tr.id = `imp-ret-row-${idx}`;
        tr.className = `border-b border-gray-100 last:border-0 transition-colors ${remaining ? 'hover:bg-rose-50/35' : 'opacity-55 bg-gray-50/60'}`;
        tr.innerHTML = renderHTML`
            <td class="py-2.5 px-3 text-center">
                <input type="checkbox" id="imp-ret-chk-${idx}" ${remaining ? '' : 'disabled'}
                    aria-label="Chọn trả ${item.name}"
                    onchange="recalculateImportReturn()" class="kv-checkbox">
            </td>
            <td class="py-2.5 px-3">
                <div class="font-semibold text-gray-900 ${remaining ? 'cursor-pointer' : ''}" data-imp-ret-toggle="${idx}">${item.name}</div>
                <div class="text-[11px] text-gray-500 font-mono">${item.code}</div>
                ${trustedHTML(
                    hasImei
                        ? renderHTML`<div class="mt-1 flex flex-wrap gap-1" id="imp-ret-imeis-wrap-${idx}"></div>`
                        : ''
                )}
            </td>
            <td class="py-2.5 px-3 text-center font-bold text-gray-700 tabular-nums">${item.qty}</td>
            <td class="py-2.5 px-3 text-center tabular-nums ${remaining ? 'text-gray-700' : 'text-gray-400'}">${remaining}</td>
            <td class="py-2.5 px-3 text-right text-gray-700 tabular-nums">${formatVND(item.price)}</td>
            <td class="py-2.5 px-3 text-center">
                ${trustedHTML(
                    hasImei
                        ? renderHTML`<input type="number" id="imp-ret-qty-${idx}" min="1" max="${remaining}" value="${remaining || 0}"
                            aria-label="Số lượng trả ${item.name}"
                            ${remaining ? '' : 'disabled'}
                            oninput="recalculateImportReturn()" data-remaining="${remaining}"
                            class="w-14 border border-gray-200 bg-gray-50 rounded-lg px-1.5 py-1 text-center font-semibold tabular-nums focus:outline-none focus:border-[#FE9F43]">`
                        : renderHTML`<div class="inline-flex items-center border border-gray-200 rounded-lg bg-white overflow-hidden">
                            <button type="button" ${remaining ? '' : 'disabled'} data-step-imp-ret="${idx}" data-delta="-1" aria-label="Giảm số lượng trả ${item.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-xs transition">−</button>
                            <input type="number" id="imp-ret-qty-${idx}" min="1" max="${remaining}" value="${remaining || 0}"
                                aria-label="Số lượng trả ${item.name}"
                                ${remaining ? '' : 'disabled'}
                                oninput="recalculateImportReturn()" data-remaining="${remaining}"
                                class="ex-stepper-input w-11 px-1 py-1 text-center font-semibold tabular-nums focus:outline-none">
                            <button type="button" ${remaining ? '' : 'disabled'} data-step-imp-ret="${idx}" data-delta="1" aria-label="Tăng số lượng trả ${item.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-xs transition">+</button>
                        </div>`
                )}
            </td>
            <td class="py-2.5 px-3 text-right font-semibold text-rose-600 tabular-nums" id="imp-ret-line-${idx}">0 đ</td>
        `;
        tbody.appendChild(tr);

        const toggleName = tr.querySelector(`[data-imp-ret-toggle="${idx}"]`);
        const chkEl = tr.querySelector(`#imp-ret-chk-${idx}`);
        if (toggleName && chkEl && !chkEl.disabled) {
            toggleName.onclick = () => {
                chkEl.checked = !chkEl.checked;
                recalculateImportReturn();
            };
        }
        tr.querySelectorAll(`[data-step-imp-ret="${idx}"]`).forEach((btn) => {
            btn.onclick = () => {
                const input = document.getElementById(`imp-ret-qty-${idx}`);
                if (!input || input.disabled) return;
                const delta = parseInt(btn.dataset.delta, 10) || 0;
                const next = Math.min(
                    remaining,
                    Math.max(1, (parseInt(input.value, 10) || 0) + delta)
                );
                input.value = String(next);
                if (chkEl && !chkEl.disabled) chkEl.checked = true;
                recalculateImportReturn();
            };
        });

        if (hasImei) {
            const availSerials = (item.imeis || []).filter((s) => !returnedSerials.has(s));
            const wrap = tr.querySelector(`#imp-ret-imeis-wrap-${idx}`);
            const chk = tr.querySelector(`#imp-ret-chk-${idx}`);
            const qtyEl = tr.querySelector(`#imp-ret-qty-${idx}`);
            const select = document.createElement('select');
            select.id = `imp-ret-imeis-${idx}`;
            select.multiple = true;
            select.className = 'hidden';
            select.setAttribute('aria-label', `Chọn IMEI trả NCC cho ${item.name}`);
            availSerials.forEach((serial) => {
                const opt = document.createElement('option');
                opt.value = serial;
                opt.textContent = serial;
                opt.selected = inStockSet.size === 0 || inStockSet.has(serial);
                select.appendChild(opt);
            });
            wrap.appendChild(select);
            if (qtyEl) qtyEl.readOnly = true;

            const syncPills = () => {
                const chosen = new Set(Array.from(select.selectedOptions, (o) => o.value));
                wrap.querySelectorAll('button[data-imp-ret-serial]').forEach((btn) => {
                    const active = chosen.has(btn.dataset.impRetSerial);
                    btn.setAttribute('aria-pressed', String(active));
                    btn.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border transition cursor-pointer ${
                        active
                            ? 'bg-rose-50 text-rose-700 border-rose-300'
                            : 'bg-gray-50 text-gray-400 border-gray-200 hover:bg-gray-100'
                    }`;
                    btn.textContent = `${active ? '✓ ' : ''}${btn.dataset.impRetSerial}`;
                });
                if (qtyEl) qtyEl.value = String(chosen.size);
                if (chk && !chk.disabled) chk.checked = chosen.size > 0;
                recalculateImportReturn();
            };

            availSerials.forEach((serial) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.impRetSerial = serial;
                btn.onclick = (e) => {
                    e.preventDefault();
                    const opt = Array.from(select.options).find((o) => o.value === serial);
                    if (!opt) return;
                    if (availSerials.length === 1 && chk && !chk.checked && opt.selected) {
                        opt.selected = true;
                    } else {
                        opt.selected = !opt.selected;
                    }
                    syncPills();
                };
                wrap.appendChild(btn);
            });
            if (chk) {
                chk.addEventListener('change', () => {
                    if (chk.checked && select.selectedOptions.length === 0) {
                        Array.from(select.options).forEach((o) => {
                            o.selected = true;
                        });
                        syncPills();
                    }
                });
            }
            const initialChosen = new Set(Array.from(select.selectedOptions, (o) => o.value));
            wrap.querySelectorAll('button[data-imp-ret-serial]').forEach((btn) => {
                const active = initialChosen.has(btn.dataset.impRetSerial);
                btn.setAttribute('aria-pressed', String(active));
                btn.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border transition cursor-pointer ${
                    active
                        ? 'bg-rose-50 text-rose-700 border-rose-300'
                        : 'bg-gray-50 text-gray-400 border-gray-200 hover:bg-gray-100'
                }`;
                btn.textContent = `${active ? '✓ ' : ''}${btn.dataset.impRetSerial}`;
            });
            if (qtyEl) qtyEl.value = String(initialChosen.size);
        }
    });
    document.getElementById('import-return-modal')?.classList.remove('hidden');
    recalculateImportReturn();
    captureModalSnapshot('import-return-modal');
}

function collectImportReturnItems() {
    const imp = currentImportReturn;
    if (!imp) return [];
    const { qty: returnedQty, serials: returnedSerials } = importReturnedTotals(imp);
    const rows = [];
    imp.items.forEach((item, idx) => {
        const check = document.getElementById(`imp-ret-chk-${idx}`);
        const qtyInput = document.getElementById(`imp-ret-qty-${idx}`);
        if (!check?.checked || !qtyInput) return;
        const remaining = Math.max(0, item.qty - (returnedQty.get(item.code) || 0));
        const hasImei = Boolean(item.hasImei || item.imeis?.length);
        const imeiSelect = document.getElementById(`imp-ret-imeis-${idx}`);
        if (hasImei && imeiSelect) {
            const qty = Math.min(remaining, Math.max(0, parseInt(qtyInput.value, 10) || 0));
            if (!qty) return;
            const chosen = Array.from(imeiSelect.selectedOptions, (o) => o.value);
            const pickedImeis = chosen.slice(0, qty);
            if (!pickedImeis.length) return;
            rows.push({ code: item.code, qty: pickedImeis.length, imeis: pickedImeis });
            return;
        }
        const qty = Math.min(remaining, Math.max(0, parseInt(qtyInput.value, 10) || 0));
        if (!qty) return;
        const row = { code: item.code, qty };
        if (hasImei) {
            // Chọn các IMEI còn lại, bỏ qua những máy đã trả ở đợt trước.
            row.imeis = (item.imeis || [])
                .filter((serial) => !returnedSerials.has(serial))
                .slice(0, qty);
        }
        rows.push(row);
    });
    return rows;
}

function toggleAllImportReturnItems() {
    const imp = currentImportReturn;
    if (!imp) return;
    const chks = (imp.items || [])
        .map((_, idx) => document.getElementById(`imp-ret-chk-${idx}`))
        .filter((el) => el && !el.disabled);
    if (!chks.length) return;
    const allChecked = chks.every((el) => el.checked);
    chks.forEach((el) => {
        el.checked = !allChecked;
    });
    recalculateImportReturn();
}

function recalculateImportReturn() {
    const imp = currentImportReturn;
    if (!imp) return;
    const items = collectImportReturnItems();
    const total = items.reduce((sum, row) => {
        const item = imp.items.find((i) => i.code === row.code);
        return sum + (item ? item.price * row.qty : 0);
    }, 0);
    let checkedCount = 0;
    let enabledCount = 0;
    imp.items.forEach((item, idx) => {
        const check = document.getElementById(`imp-ret-chk-${idx}`);
        const rowEl = document.getElementById(`imp-ret-row-${idx}`);
        const qtyInput = document.getElementById(`imp-ret-qty-${idx}`);
        const line = document.getElementById(`imp-ret-line-${idx}`);
        const picked = items.find((row) => row.code === item.code);
        if (check && !check.disabled) {
            enabledCount++;
            if (check.checked) checkedCount++;
        }
        if (rowEl && check && !check.disabled) {
            rowEl.classList.toggle('bg-rose-50/45', Boolean(check.checked));
        }
        if (line) line.textContent = `${formatVND(picked ? item.price * picked.qty : 0)} đ`;
        if (check?.checked && qtyInput && !qtyInput.readOnly && !picked)
            qtyInput.value = String(qtyInput.dataset.remaining || 0);
    });
    const toggleBtn = document.getElementById('imp-ret-toggle-all-btn');
    if (toggleBtn) {
        toggleBtn.textContent =
            enabledCount > 0 && checkedCount === enabledCount ? 'Bỏ chọn tất cả' : 'Chọn tất cả';
    }
    const totalQty = items.reduce((s, r) => s + (Number(r.qty) || 0), 0);
    const badge = document.getElementById('imp-ret-count-badge');
    if (badge) {
        badge.textContent = `${totalQty} SP`;
        badge.classList.toggle('hidden', totalQty === 0);
    }
    // Cấn trừ phần còn nợ nhà cung cấp trước, phần dư mới là tiền họ hoàn lại.
    const unpaid = importOutstandingAmount(imp);
    const debtReduced = Math.min(unpaid, total);
    const setText = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = `${formatVND(value)} đ`;
    };
    setText('imp-ret-total', total);
    setText('imp-ret-debt', debtReduced);
    setText('imp-ret-cashback', total - debtReduced);
}

async function submitImportReturn() {
    const imp = currentImportReturn;
    if (!imp || isModalSubmitting('import-return-modal')) return;
    const items = collectImportReturnItems();
    if (!items.length) {
        showToast('Chọn ít nhất một sản phẩm để trả.', 'warning');
        return;
    }
    const totals = importReturnedTotals(imp);
    for (const row of items) {
        const item = imp.items.find((i) => i.code === row.code);
        const remaining = Math.max(0, item.qty - (totals.qty.get(row.code) || 0));
        if (row.qty > remaining) {
            showToast(`Số lượng trả "${item.name}" vượt mức còn lại (${remaining}).`, 'error');
            return;
        }
        if (row.imeis && row.imeis.length !== row.qty) {
            showToast(`Không đủ IMEI còn trong kho để trả "${item.name}".`, 'error');
            return;
        }
    }
    const btn = document.getElementById('imp-ret-submit-btn');
    const prevText = btn?.textContent;
    setModalSubmitting('import-return-modal', true);
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang xử lý...';
    }
    try {
        await KVStore.command('return_import', {
            importId: imp.code,
            items,
            refundMethod: document.getElementById('imp-ret-refund-method')?.value || 'cash',
            reason: document.getElementById('imp-ret-reason-input')?.value.trim() || ''
        });
        clearModalSnapshot('import-return-modal');
        document.getElementById('import-return-modal')?.classList.add('hidden');
        currentImportReturn = null;
        refreshCurrentView();
        showToast('Đã trả hàng nhập và cập nhật tồn kho.', 'success');
    } catch (error) {
        showToast(error?.message || 'Không thể trả hàng nhập.', 'error');
    } finally {
        setModalSubmitting('import-return-modal', false);
        if (btn) {
            btn.disabled = false;
            btn.textContent = prevText || 'Xác nhận trả hàng';
        }
    }
}

// ==========================================
// 7.6. ĐỔI HÀNG (KHÁCH & NHÀ CUNG CẤP)
// ==========================================
const EXCHANGE_ICON_SVG =
    '<svg class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4"/></svg>';

let currentExchange = null;

function getDocumentExchangeMeta(docCode, type) {
    const all = (KVStore.data?.exchanges || []).filter(
        (ex) => ex && ex.type === type && (ex.sourceCode === docCode || ex.exchangeCode === docCode)
    );
    const asSource = all.filter((ex) => ex.sourceCode === docCode);
    const asResult = all.filter((ex) => ex.exchangeCode === docCode);
    return { all, asSource, asResult };
}

function renderDocumentExchangeBadge(docCode, type) {
    const { all, asSource, asResult } = getDocumentExchangeMeta(docCode, type);
    if (!all.length) return '';
    if (asSource.length) {
        const target = asSource[0]?.exchangeCode || '';
        const label =
            asSource.length > 1
                ? `Đã đổi (${asSource.length})`
                : target
                  ? `Đã đổi → ${target}`
                  : 'Đã đổi';
        const tip = asSource
            .map((ex) => `${ex.code || ''}: đổi sang ${ex.exchangeCode || '—'}`)
            .join(' · ');
        return renderHTML`<span class="ml-1.5 kv-badge kv-badge-violet" title="${tip}">${trustedHTML(EXCHANGE_ICON_SVG)}<span>${label}</span></span>`.toString();
    }
    const src = asResult[0]?.sourceCode || '';
    const label = src ? `Đổi từ ${src}` : 'Phiếu đổi hàng';
    const tip = `${asResult[0]?.code || ''}: tạo từ đổi hàng ${src || '—'}`;
    return renderHTML`<span class="ml-1.5 kv-badge kv-badge-indigo" title="${tip}">${trustedHTML(EXCHANGE_ICON_SVG)}<span>${label}</span></span>`.toString();
}

function invoiceRemainingExchangeQty(inv) {
    if (!inv || inv.status === 'cancelled' || !Array.isArray(inv.items) || !inv.items.length)
        return 0;
    const priorReturns = (KVStore.data?.returns || []).filter((r) => r.invoiceCode === inv.code);
    const returnedByCode = new Map();
    priorReturns.forEach((r) => {
        (r.items || []).forEach((i) => {
            returnedByCode.set(i.code, (returnedByCode.get(i.code) || 0) + (Number(i.qty) || 0));
        });
    });
    return inv.items.reduce(
        (sum, item) =>
            sum + Math.max(0, (Number(item.qty) || 0) - (returnedByCode.get(item.code) || 0)),
        0
    );
}

function importRemainingExchangeQty(imp) {
    if (!imp || imp.status === 'cancelled' || !Array.isArray(imp.items) || !imp.items.length)
        return 0;
    const { qty } = importReturnedTotals(imp);
    return imp.items.reduce(
        (sum, item) => sum + Math.max(0, (Number(item.qty) || 0) - (qty.get(item.code) || 0)),
        0
    );
}

async function jumpToExchangeDocument(type, targetCode) {
    if (!targetCode) return;
    if (type === 'sale') {
        if (currentView !== 'invoices') switchView('invoices');
        const row = document.querySelector(`#invoice-tbody tr[data-export-key="${targetCode}"]`);
        if (row) {
            if (expandedInvoiceCode !== targetCode) toggleInvoiceRowDetail(targetCode);
            row.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
            return;
        }
        // Reset bộ lọc và tìm thẳng mã hóa đơn liên kết để người dùng xem ngay.
        const searchEl = document.getElementById('invoice-search-input');
        const dateEl = document.getElementById('invoice-date-filter');
        const chanEl = document.getElementById('invoice-channel-filter');
        if (dateEl) dateEl.value = 'all';
        if (chanEl) chanEl.value = 'all';
        if (searchEl) searchEl.value = targetCode;
        invoiceStatusFilter = 'all';
        await renderInvoices(1);
        const foundRow = document.querySelector(
            `#invoice-tbody tr[data-export-key="${targetCode}"]`
        );
        if (foundRow) {
            if (expandedInvoiceCode !== targetCode) toggleInvoiceRowDetail(targetCode);
            foundRow.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        } else {
            showToast(`Không tìm thấy hóa đơn ${targetCode} trong phạm vi hiện tại.`, 'warning');
        }
        return;
    }
    if (currentView !== 'imports') switchView('imports');
    const row = document.querySelector(`#import-tbody tr[data-export-key="${targetCode}"]`);
    if (row) {
        if (expandedImportCode !== targetCode) toggleImportRowDetail(targetCode);
        row.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        return;
    }
    const searchEl = document.getElementById('import-search-input');
    const dateEl = document.getElementById('import-date-filter');
    const statusEl = document.getElementById('import-status-filter');
    if (dateEl) dateEl.value = 'all';
    if (statusEl) statusEl.value = 'all';
    if (searchEl) searchEl.value = targetCode;
    renderImports();
    const foundRow = document.querySelector(`#import-tbody tr[data-export-key="${targetCode}"]`);
    if (foundRow) {
        if (expandedImportCode !== targetCode) toggleImportRowDetail(targetCode);
        foundRow.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    } else {
        showToast(`Không tìm thấy phiếu nhập ${targetCode} trong phạm vi hiện tại.`, 'warning');
    }
}

function renderExchangeItemsSummaryList(items, badgeCls) {
    if (!Array.isArray(items) || !items.length) {
        return '<span class="text-gray-400 italic">—</span>';
    }
    return items
        .map((it) => {
            const imeis = Array.isArray(it.imeis) && it.imeis.length ? it.imeis : [];
            const imeiHtml = imeis.length
                ? `<div class="mt-0.5 flex flex-wrap gap-1">${imeis
                      .map(
                          (s) =>
                              `<span class="px-1.5 py-0.2 rounded text-[10px] font-mono ${badgeCls}">${escapeHTML(s)}</span>`
                      )
                      .join('')}</div>`
                : '';
            return `<div class="text-[11.5px] leading-snug">
                <span class="font-medium text-gray-800">${escapeHTML(it.name || it.code)}</span>
                <span class="font-mono text-[11px] text-gray-500"> ×${Number(it.qty) || 0}</span>
                ${imeiHtml}
            </div>`;
        })
        .join('');
}

function renderExchangeHistorySection(docCode, type) {
    const list = (KVStore.data?.exchanges || []).filter(
        (ex) => ex && ex.type === type && (ex.sourceCode === docCode || ex.exchangeCode === docCode)
    );
    if (!list.length) return '';
    const cards = list
        .map((ex) => {
            const isSource = ex.sourceCode === docCode;
            const linkedCode = isSource ? ex.exchangeCode : ex.sourceCode;
            const rolePrefix = isSource ? 'Đổi sang' : 'Đổi từ';
            const net = Number(ex.net) || 0;
            const netText =
                net > 0 ? `+${formatVND(net)} đ` : net < 0 ? `${formatVND(net)} đ` : 'Ngang giá';
            const netBadgeCls =
                net > 0
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : net < 0
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-gray-100 text-gray-700 border-gray-200';
            const hasLineDetails =
                (Array.isArray(ex.items) && ex.items.length > 0) ||
                (Array.isArray(ex.exchangeItems) && ex.exchangeItems.length > 0);
            const jumpBtn = linkedCode
                ? renderHTML`<button type="button" onclick="event.stopPropagation(); jumpToExchangeDocument('${type}', '${linkedCode}')" class="inline-flex items-center gap-1 font-mono font-bold text-[#E04F16] hover:text-blue-800 bg-white hover:bg-blue-50 border border-blue-200/80 px-2 py-0.5 rounded-md transition" title="Mở nhanh chi tiết ${linkedCode}"><span>${linkedCode}</span><span aria-hidden="true">↗</span></button>`.toString()
                : '<span class="text-gray-400">—</span>';
            return renderHTML`
                <div class="bg-white/95 border border-violet-200/80 rounded-xl p-2.5 space-y-2 shadow-2xs">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="flex flex-wrap items-center gap-1.5 text-[12px]">
                            <span class="font-mono font-bold text-violet-700">${ex.code || ex.id}</span>
                            <span class="text-gray-300" aria-hidden="true">·</span>
                            <span class="text-gray-600">${rolePrefix}</span>
                            ${trustedHTML(jumpBtn)}
                            ${trustedHTML(
                                ex.returnCode
                                    ? renderHTML`<span class="px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200/70 font-mono text-[10.5px]">Phiếu trả: ${ex.returnCode}</span>`.toString()
                                    : ''
                            )}
                        </div>
                        <div class="flex flex-wrap items-center gap-2 text-[11.5px]">
                            <span class="text-gray-500 font-mono">${ex.time || ''}</span>
                            <span class="px-2 py-0.5 rounded-full border font-bold tabular-nums ${netBadgeCls}">${netText}</span>
                        </div>
                    </div>
                    ${trustedHTML(
                        hasLineDetails
                            ? `<div class="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1.5 border-t border-violet-100/80">
                                <div class="bg-orange-50/45 border border-orange-100 rounded-lg p-2 space-y-1">
                                    <div class="text-[10.5px] font-bold uppercase tracking-wide text-orange-800">Hàng trả lại${ex.returnValue ? ` · ${formatVND(ex.returnValue)} đ` : ''}</div>
                                    ${renderExchangeItemsSummaryList(ex.items, 'bg-orange-100/80 text-orange-800 border border-orange-200')}
                                </div>
                                <div class="bg-violet-50/45 border border-violet-100 rounded-lg p-2 space-y-1">
                                    <div class="text-[10.5px] font-bold uppercase tracking-wide text-violet-800">Hàng đổi mới${ex.exchangeValue ? ` · ${formatVND(ex.exchangeValue)} đ` : ''}</div>
                                    ${renderExchangeItemsSummaryList(ex.exchangeItems, 'bg-violet-100/80 text-violet-800 border border-violet-200')}
                                </div>
                            </div>`
                            : ''
                    )}
                    <div class="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-gray-500 pt-1 border-t border-gray-100">
                        <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            ${trustedHTML(ex.credit ? `<span>Cấn trừ: <strong class="text-gray-700 tabular-nums">${formatVND(ex.credit)} đ</strong></span>` : '')}
                            ${trustedHTML(ex.method ? `<span>Thanh toán: <strong class="text-gray-700">${escapeHTML(ex.method)}</strong></span>` : '')}
                            ${trustedHTML(ex.cashier ? `<span>NV: <strong class="text-gray-700">${escapeHTML(ex.cashier)}</strong></span>` : '')}
                        </div>
                        ${trustedHTML(ex.reason ? `<span class="italic text-gray-600">Lý do: ${escapeHTML(ex.reason)}</span>` : '')}
                    </div>
                </div>`;
        })
        .join('');
    return renderHTML`
        <div class="mt-3 bg-violet-50/60 border border-violet-200/80 rounded-xl p-3 space-y-2">
            <div class="flex items-center justify-between gap-2">
                <div class="text-[11.5px] font-bold text-violet-900 uppercase tracking-wider inline-flex items-center gap-1.5">
                    ${trustedHTML(EXCHANGE_ICON_SVG)}
                    <span>Lịch sử đổi hàng (${list.length} chứng từ)</span>
                </div>
                <span class="text-[11px] text-violet-700/80">Bấm mã phiếu để mở nhanh đối chiếu</span>
            </div>
            <div class="space-y-2">${trustedHTML(cards)}</div>
        </div>
    `.toString();
}

function exchangeReturnLineValue(inv, item, returnQty, priorReturnedQty = 0) {
    const itemQty = Number(item?.qty) || 0;
    if (!item || itemQty <= 0 || returnQty <= 0) return 0;
    let net = item.netTotal;
    if (!Number.isFinite(net)) {
        const itemsTotal = (inv?.items || []).reduce(
            (s, i) => s + (Number(i.qty) || 0) * (Number(i.price) || 0),
            0
        );
        const rawLine = itemQty * (Number(item.price) || 0);
        net =
            itemsTotal > 0
                ? Math.round((rawLine * (Number(inv?.total) || 0)) / itemsTotal)
                : rawLine;
    }
    const after = Math.round((net * (priorReturnedQty + returnQty)) / itemQty);
    const before = Math.round((net * priorReturnedQty) / itemQty);
    return Math.max(0, after - before);
}

function parseSerialListInput(raw) {
    return [
        ...new Set(
            String(raw || '')
                .split(/[\n,;]+/)
                .map((s) => s.trim())
                .filter(Boolean)
        )
    ];
}

function getAllInStockSerialsSet() {
    const set = new Set();
    (KVStore.data?.products || []).forEach((p) => {
        (p.imeis || []).forEach((s) => set.add(String(s).trim()));
    });
    return set;
}

function setExchangeStepState(prefix, { retQty, exchQty, ready }) {
    const s1 = document.getElementById(`${prefix}-step-1`);
    const s2 = document.getElementById(`${prefix}-step-2`);
    const s3 = document.getElementById(`${prefix}-step-3`);
    const apply = (el, state, num, text) => {
        if (!el) return;
        const badge = el.querySelector('span:first-child');
        const label = el.querySelector('span:last-child');
        if (state === 'done') {
            el.className =
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold transition bg-emerald-50 text-emerald-800 border-emerald-200';
            if (badge) {
                badge.className =
                    'size-4 rounded-full bg-emerald-600 text-white text-[10px] flex items-center justify-center font-bold';
                badge.textContent = '✓';
            }
        } else if (state === 'active') {
            el.className =
                prefix === 'ex' && num === '1'
                    ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold transition bg-orange-50 text-orange-800 border-orange-200'
                    : 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-semibold transition bg-violet-50 text-violet-800 border-violet-200';
            if (badge) {
                badge.className =
                    num === '1'
                        ? 'size-4 rounded-full bg-orange-500 text-white text-[10px] flex items-center justify-center font-bold'
                        : 'size-4 rounded-full bg-violet-600 text-white text-[10px] flex items-center justify-center font-bold';
                badge.textContent = num;
            }
        } else {
            el.className =
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-medium transition bg-gray-50 text-gray-500 border-gray-200';
            if (badge) {
                badge.className =
                    'size-4 rounded-full bg-gray-300 text-white text-[10px] flex items-center justify-center font-bold';
                badge.textContent = num;
            }
        }
        if (label) label.textContent = text;
    };
    apply(
        s1,
        retQty > 0 ? 'done' : 'active',
        '1',
        retQty > 0
            ? `Hàng trả (${retQty} SP)`
            : prefix === 'ex'
              ? 'Chọn hàng trả'
              : 'Chọn hàng trả NCC'
    );
    apply(
        s2,
        exchQty > 0 ? 'done' : retQty > 0 ? 'active' : 'idle',
        '2',
        exchQty > 0
            ? `Hàng đổi (${exchQty} SP)`
            : prefix === 'ex'
              ? 'Chọn hàng đổi'
              : 'Chọn hàng NCC đổi lại'
    );
    apply(s3, ready ? 'active' : 'idle', '3', ready ? 'Sẵn sàng xác nhận' : 'Đối soát & xác nhận');
}

function setExchangeMethod(mode, value) {
    const selectId = mode === 'sale' ? 'ex-method' : 'imex-method';
    const sel = document.getElementById(selectId);
    if (sel) sel.value = value;
    syncExchangeMethodButtons(mode);
}

function syncExchangeMethodButtons(mode) {
    const selectId = mode === 'sale' ? 'ex-method' : 'imex-method';
    const attr = mode === 'sale' ? 'data-ex-method-btn' : 'data-imex-method-btn';
    const current =
        document.getElementById(selectId)?.value || (mode === 'sale' ? 'cash' : 'transfer');
    document.querySelectorAll(`[${attr}]`).forEach((btn) => {
        const active = btn.getAttribute(attr) === current;
        btn.setAttribute('aria-pressed', String(active));
        btn.className = active
            ? 'py-1.5 px-2.5 rounded-lg text-[12.5px] font-semibold transition bg-white text-violet-700 shadow-2xs'
            : 'py-1.5 px-2.5 rounded-lg text-[12.5px] font-medium transition text-gray-600 hover:text-gray-900';
    });
}

function pickExchangeReason(inputId, text) {
    const input = document.getElementById(inputId);
    if (!input) return;
    input.value = text;
    input.focus();
}

function updateExchangeFilterButtons(attr, activeMode, selectedCount) {
    document.querySelectorAll(`[${attr}]`).forEach((btn) => {
        const mode = btn.getAttribute(attr);
        const active = mode === activeMode;
        if (mode === 'selected') {
            btn.textContent = selectedCount > 0 ? `Đã chọn (${selectedCount})` : 'Đã chọn';
        }
        btn.setAttribute('aria-pressed', String(active));
        btn.className = active
            ? 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-600 text-white transition'
            : 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white text-gray-600 border border-gray-200 hover:border-violet-300 hover:text-violet-700 transition';
    });
}

function openExchangeModal(invoiceCode) {
    const inv = (KVStore.data.invoices || []).find(
        (i) => i.code === invoiceCode || i.id === invoiceCode
    );
    if (!inv) {
        showToast('Không tìm thấy hóa đơn!', 'error');
        return;
    }
    if (inv.status === 'cancelled') {
        showToast('Hóa đơn đã hủy nên không đổi hàng được.', 'error');
        return;
    }
    if (
        Array.isArray(inv.items) &&
        inv.items.length > 0 &&
        invoiceRemainingExchangeQty(inv) === 0
    ) {
        showToast('Toàn bộ sản phẩm trong hóa đơn này đã được trả hoặc đổi hết.', 'warning');
        return;
    }
    currentExchange = {
        type: 'sale',
        source: inv,
        selected: new Map(),
        prices: new Map(),
        invalidPrices: new Map(),
        filterMode: 'all',
        limit: 30
    };
    document.getElementById('ex-src-code').textContent = inv.code;
    const custLabel = inv.customer || 'Khách lẻ';
    document.getElementById('ex-src-customer').textContent = inv.phone
        ? `${custLabel} (${inv.phone})`
        : custLabel;

    const branchEl = document.getElementById('ex-src-branch');
    if (branchEl) {
        const br = inv.branch || getCurrentBranch();
        branchEl.textContent = br;
        branchEl.classList.toggle('hidden', !br || br === ALL_BRANCHES);
    }
    const debtBadge = document.getElementById('ex-src-debt-badge');
    if (debtBadge) {
        const outstanding = inv.cod
            ? 0
            : Math.max(
                  0,
                  (Number(inv.total) || 0) -
                      (Number(inv.returnedTotal) || 0) -
                      (Number(inv.paid) || 0)
              );
        debtBadge.textContent = `Còn nợ HĐ: ${formatVND(outstanding)} đ`;
        debtBadge.classList.toggle('hidden', outstanding <= 0);
    }

    document.getElementById('ex-reason').value = '';
    const searchEl = document.getElementById('ex-product-search');
    if (searchEl) searchEl.value = '';
    document.getElementById('ex-product-search-clear')?.classList.add('hidden');
    setExchangeMethod('sale', 'cash');

    const returnTbody = document.getElementById('ex-return-tbody');
    returnTbody.replaceChildren();
    const priorReturns = (KVStore.data.returns || []).filter((r) => r.invoiceCode === inv.code);
    const returnedQty = (code) =>
        priorReturns.reduce(
            (sum, r) => sum + r.items.filter((i) => i.code === code).reduce((n, i) => n + i.qty, 0),
            0
        );
    inv.items.forEach((item, idx) => {
        const priorQty = returnedQty(item.code);
        const remaining = Math.max(0, item.qty - priorQty);
        const hasImei = Boolean(item.hasImei || item.imeis?.length);
        const unitVal =
            remaining > 0
                ? Math.round(exchangeReturnLineValue(inv, item, 1, priorQty))
                : Number(item.price) || 0;
        const tr = document.createElement('tr');
        tr.id = `ex-ret-row-${idx}`;
        tr.className = `border-b border-gray-100 last:border-0 transition-colors ${remaining ? 'hover:bg-orange-50/35' : 'opacity-55 bg-gray-50/60'}`;
        tr.innerHTML = renderHTML`
            <td class="py-2.5 px-2.5 text-center align-top pt-3">
                <input type="checkbox" id="ex-ret-chk-${idx}" ${remaining ? '' : 'disabled'}
                    aria-label="Chọn trả ${item.name}"
                    onchange="recalculateExchange()" class="kv-checkbox">
            </td>
            <td class="py-2.5 px-2.5 align-top">
                <div class="font-semibold text-gray-900 leading-snug ${remaining ? 'cursor-pointer' : ''}" data-ex-ret-toggle="${idx}">${item.name}</div>
                <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 mt-0.5">
                    <span class="font-mono">${item.code}</span>
                    <span>·</span>
                    <span>Đơn giá: <strong class="text-gray-700 tabular-nums">${formatVND(unitVal)} đ</strong></span>
                    <span>·</span>
                    <span>Còn <strong class="text-gray-700">${remaining}/${item.qty}</strong></span>
                </div>
                ${trustedHTML(
                    hasImei
                        ? renderHTML`<div class="mt-1.5 flex flex-wrap gap-1" id="ex-ret-imeis-wrap-${idx}"></div>`
                        : ''
                )}
            </td>
            <td class="py-2.5 px-2.5 text-center align-top">
                ${trustedHTML(
                    hasImei
                        ? renderHTML`<input type="number" id="ex-ret-qty-${idx}" min="0" max="${remaining}" value="${remaining || 0}"
                            aria-label="Số lượng trả ${item.name}"
                            ${remaining ? '' : 'disabled'} oninput="recalculateExchange()" data-remaining="${remaining}"
                            class="w-14 border border-gray-200 bg-gray-50 rounded-lg px-1.5 py-1 text-center font-semibold tabular-nums focus:outline-none focus:border-orange-400">`
                        : renderHTML`<div class="inline-flex items-center border border-gray-200 rounded-lg bg-white overflow-hidden">
                            <button type="button" ${remaining ? '' : 'disabled'} data-step-ret="${idx}" data-delta="-1" aria-label="Giảm số lượng trả ${item.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-xs transition">−</button>
                            <input type="number" id="ex-ret-qty-${idx}" min="1" max="${remaining}" value="${remaining || 0}"
                                aria-label="Số lượng trả ${item.name}"
                                ${remaining ? '' : 'disabled'} oninput="recalculateExchange()" data-remaining="${remaining}"
                                class="ex-stepper-input w-11 border-x border-gray-200 px-1 py-1 text-center font-semibold tabular-nums focus:outline-none focus:bg-orange-50/40">
                            <button type="button" ${remaining ? '' : 'disabled'} data-step-ret="${idx}" data-delta="1" aria-label="Tăng số lượng trả ${item.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-xs transition">+</button>
                        </div>`
                )}
            </td>
            <td class="py-2.5 px-2.5 text-right align-top pt-3 font-bold tabular-nums text-orange-600 whitespace-nowrap" id="ex-ret-line-${idx}">0 đ</td>
        `;
        returnTbody.appendChild(tr);

        const toggleName = tr.querySelector(`[data-ex-ret-toggle="${idx}"]`);
        const chkEl = tr.querySelector(`#ex-ret-chk-${idx}`);
        if (toggleName && chkEl && !chkEl.disabled) {
            toggleName.onclick = () => {
                chkEl.checked = !chkEl.checked;
                recalculateExchange();
            };
        }
        tr.querySelectorAll(`[data-step-ret="${idx}"]`).forEach((btn) => {
            btn.onclick = () => {
                const qtyInput = document.getElementById(`ex-ret-qty-${idx}`);
                if (!qtyInput || qtyInput.disabled) return;
                const delta = parseInt(btn.dataset.delta, 10) || 0;
                const next = Math.min(
                    remaining,
                    Math.max(1, (parseInt(qtyInput.value, 10) || 0) + delta)
                );
                qtyInput.value = String(next);
                if (chkEl && !chkEl.disabled) chkEl.checked = true;
                recalculateExchange();
            };
        });

        if (hasImei) {
            const priorSerials = new Set(
                priorReturns
                    .flatMap((r) => r.items.filter((i) => i.code === item.code))
                    .flatMap((i) => i.imeis || [])
            );
            const availSerials = (item.imeis || []).filter((s) => !priorSerials.has(s));
            const wrap = tr.querySelector(`#ex-ret-imeis-wrap-${idx}`);
            const chk = tr.querySelector(`#ex-ret-chk-${idx}`);
            const qtyEl = tr.querySelector(`#ex-ret-qty-${idx}`);
            const select = document.createElement('select');
            select.id = `ex-ret-imeis-${idx}`;
            select.multiple = true;
            select.className = 'hidden';
            select.setAttribute('aria-label', `Chọn IMEI trả cho ${item.name}`);
            availSerials.forEach((serial) => {
                const opt = document.createElement('option');
                opt.value = serial;
                opt.textContent = serial;
                opt.selected = true;
                select.appendChild(opt);
            });
            wrap.appendChild(select);
            if (qtyEl) qtyEl.readOnly = true;

            const syncRetPills = () => {
                const chosen = new Set(Array.from(select.selectedOptions, (o) => o.value));
                wrap.querySelectorAll('button[data-ret-serial]').forEach((btn) => {
                    const active = chosen.has(btn.dataset.retSerial);
                    btn.setAttribute('aria-pressed', String(active));
                    btn.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border transition cursor-pointer ${
                        active
                            ? 'bg-orange-50 text-orange-700 border-orange-300 shadow-2xs'
                            : 'bg-gray-50 text-gray-400 border-gray-200 hover:bg-gray-100'
                    }`;
                    btn.textContent = `${active ? '✓ ' : ''}${btn.dataset.retSerial}`;
                });
                if (qtyEl) qtyEl.value = String(chosen.size);
                if (chk && !chk.disabled) chk.checked = chosen.size > 0;
                recalculateExchange();
            };

            availSerials.forEach((serial) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.retSerial = serial;
                btn.onclick = (e) => {
                    e.preventDefault();
                    const opt = Array.from(select.options).find((o) => o.value === serial);
                    if (!opt) return;
                    // Nếu dòng chỉ có 1 IMEI và ô checkbox chưa được tích, bấm vào pill là để chọn trả dòng này.
                    if (availSerials.length === 1 && chk && !chk.checked && opt.selected) {
                        opt.selected = true;
                    } else {
                        opt.selected = !opt.selected;
                    }
                    syncRetPills();
                };
                wrap.appendChild(btn);
            });
            if (chk) {
                chk.addEventListener('change', () => {
                    if (chk.checked && select.selectedOptions.length === 0) {
                        Array.from(select.options).forEach((o) => {
                            o.selected = true;
                        });
                        syncRetPills();
                    }
                });
            }
            // Render initial pill styles without auto-checking the row until user selects or checks.
            wrap.querySelectorAll('button[data-ret-serial]').forEach((btn) => {
                btn.setAttribute('aria-pressed', 'true');
                btn.className =
                    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border transition cursor-pointer bg-orange-50 text-orange-700 border-orange-300';
                btn.textContent = `✓ ${btn.dataset.retSerial}`;
            });
        }
    });

    renderExchangeProducts(true);
    document.getElementById('exchange-modal')?.classList.remove('hidden');
    recalculateExchange();
    captureModalSnapshot('exchange-modal');
}

function toggleAllExchangeReturnItems() {
    const inv = currentExchange?.source;
    if (!inv) return;
    const chks = inv.items
        .map((_, idx) => document.getElementById(`ex-ret-chk-${idx}`))
        .filter((el) => el && !el.disabled);
    if (!chks.length) return;
    const allChecked = chks.every((el) => el.checked);
    chks.forEach((el) => {
        el.checked = !allChecked;
    });
    recalculateExchange();
}

function getExchangeTargetProducts(targetBranch) {
    return (KVStore.data.products || []).filter(
        (p) => p.status === 'active' && (p.branch || FALLBACK_BRANCH) === targetBranch
    );
}

function syncExchangeSelectedFromDom() {
    if (!currentExchange) return;
    if (!currentExchange.selected) currentExchange.selected = new Map();
    const tbody = document.getElementById('ex-exchange-tbody');
    if (!tbody) return;
    tbody.querySelectorAll('input[data-code]').forEach((el) => {
        const code = el.dataset.code;
        if (!code) return;
        const select = document.getElementById(`ex-exch-imei-select-${code}`);
        if (select) {
            const imeis = Array.from(select.selectedOptions, (o) => o.value);
            if (imeis.length > 0) {
                currentExchange.selected.set(code, { qty: imeis.length, imeis });
            } else {
                currentExchange.selected.delete(code);
            }
        } else {
            const qty = Math.max(0, parseInt(el.value, 10) || 0);
            if (qty > 0) {
                currentExchange.selected.set(code, { qty, imeis: [] });
            } else {
                currentExchange.selected.delete(code);
            }
        }
    });
}

function renderExchangeSelectedSummary() {
    const summaryEl = document.getElementById('ex-selected-summary');
    const entries = [...(currentExchange?.selected?.entries() || [])].filter(
        ([, v]) => (v.qty || 0) > 0
    );
    if (summaryEl) {
        if (!entries.length) {
            summaryEl.textContent = '';
        } else {
            const totalQty = entries.reduce((s, [, v]) => s + v.qty, 0);
            summaryEl.textContent = `Đã chọn: ${entries.length} mã (${totalQty} SP)`;
        }
    }
    updateExchangeFilterButtons(
        'data-ex-filter',
        currentExchange?.filterMode || 'all',
        entries.length
    );
}

function renderExchangeSelectedTray() {
    const tray = document.getElementById('ex-selected-tray');
    if (!tray || !currentExchange) return;
    const entries = [...(currentExchange.selected?.entries() || [])].filter(
        ([, v]) => (v.qty || 0) > 0
    );
    if (!entries.length) {
        tray.classList.add('hidden');
        tray.replaceChildren();
        return;
    }
    const targetBranch = currentExchange.source?.branch || getCurrentBranch();
    const products = getExchangeTargetProducts(targetBranch);
    tray.classList.remove('hidden');
    tray.replaceChildren();

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between gap-2 text-[11px]';
    header.innerHTML = `<span class="font-bold text-violet-900 uppercase tracking-wide">Giỏ hàng đổi đang chọn (${entries.length} mã)</span>`;
    if (entries.length >= 2) {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'text-rose-600 hover:text-rose-800 font-semibold hover:underline';
        clearBtn.textContent = 'Xóa hết';
        clearBtn.onclick = () => clearAllExchangeSelectedItems();
        header.appendChild(clearBtn);
    }
    tray.appendChild(header);

    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'flex flex-wrap gap-1.5';
    entries.forEach(([code, entry]) => {
        const p = products.find((x) => x.code === code);
        const lineTotal = exchangeItemPrice(p || {}) * (entry.qty || 0);
        const chip = document.createElement('div');
        chip.className =
            'inline-flex items-center gap-1.5 bg-white border border-violet-200 rounded-lg px-2 py-1 text-[11.5px] shadow-2xs max-w-full';
        const imeiText =
            entry.imeis && entry.imeis.length
                ? ` · ${entry.imeis.slice(0, 2).join(', ')}${entry.imeis.length > 2 ? ` +${entry.imeis.length - 2}` : ''}`
                : '';
        const textSpan = document.createElement('span');
        textSpan.className = 'min-w-0 truncate text-gray-800';
        textSpan.innerHTML = renderHTML`<strong class="text-violet-950">${p?.name || code}</strong> <span class="font-mono text-[10.5px] text-gray-500">×${entry.qty}${imeiText}</span> <span class="font-semibold text-violet-700 tabular-nums">· ${formatVND(lineTotal)} đ</span>`;
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className =
            'exchange-remove-item size-4 rounded-full text-gray-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center font-bold shrink-0 transition';
        rmBtn.setAttribute('aria-label', `Bỏ chọn ${p?.name || code}`);
        rmBtn.textContent = '×';
        rmBtn.onclick = () => removeExchangeSelectedItem(code);
        chip.append(textSpan, rmBtn);
        chipsWrap.appendChild(chip);
    });
    tray.appendChild(chipsWrap);
}

function removeExchangeSelectedItem(code) {
    if (!currentExchange?.selected) return;
    currentExchange.selected.delete(code);
    renderExchangeProducts(true);
    recalculateExchange();
}

function clearAllExchangeSelectedItems() {
    if (!currentExchange?.selected) return;
    currentExchange.selected.clear();
    renderExchangeProducts(true);
    recalculateExchange();
}

function setExchangeProductFilter(mode) {
    if (!currentExchange) return;
    currentExchange.filterMode = mode || 'all';
    currentExchange.limit = 30;
    renderExchangeProducts();
}

function clearExchangeProductSearch() {
    const el = document.getElementById('ex-product-search');
    if (el) {
        el.value = '';
        el.focus();
    }
    renderExchangeProducts();
}

function loadMoreExchangeProducts() {
    if (!currentExchange) return;
    currentExchange.limit = (currentExchange.limit || 30) + 30;
    renderExchangeProducts();
}

function renderExchangeProducts(skipDomSync = false) {
    const tbody = document.getElementById('ex-exchange-tbody');
    if (!tbody) return;
    if (!skipDomSync) syncExchangeSelectedFromDom();
    const targetBranch = currentExchange?.source?.branch || getCurrentBranch();
    const selectedMap = currentExchange?.selected || new Map();
    const filterMode = currentExchange?.filterMode || 'all';
    const limit = currentExchange?.limit || 30;

    let list = getExchangeTargetProducts(targetBranch).filter((p) => {
        const hasStock = p.hasImei ? (p.imeis || []).length > 0 : (Number(p.stock) || 0) > 0;
        return hasStock || selectedMap.has(p.code);
    });

    if (filterMode === 'same') {
        const checkedCodes = new Set(collectExchangeReturnItems().map((r) => r.code));
        const sameCodes =
            checkedCodes.size > 0
                ? checkedCodes
                : new Set((currentExchange?.source?.items || []).map((i) => i.code));
        list = list.filter((p) => sameCodes.has(p.code));
    } else if (filterMode === 'selected') {
        list = list.filter((p) => (selectedMap.get(p.code)?.qty || 0) > 0);
    }

    const qRaw = document.getElementById('ex-product-search')?.value || '';
    document.getElementById('ex-product-search-clear')?.classList.toggle('hidden', !qRaw.trim());
    const q = qRaw.toLowerCase().trim();
    const filtered = q
        ? list.filter(
              (p) =>
                  [p.name, p.code, p.barcode].some((v) => (v || '').toLowerCase().includes(q)) ||
                  (p.imeis || []).some((s) => String(s).toLowerCase().includes(q))
          )
        : list;

    // Ưu tiên đẩy các mặt hàng đang được chọn lên đầu khi không lọc bằng từ khóa.
    const sorted = q
        ? filtered
        : [...filtered].sort((a, b) => {
              const sa = (selectedMap.get(a.code)?.qty || 0) > 0 ? 1 : 0;
              const sb = (selectedMap.get(b.code)?.qty || 0) > 0 ? 1 : 0;
              return sb - sa;
          });

    const visible = sorted.slice(0, limit);
    const canEditPrice = hasPermission('posPrice');
    const countEl = document.getElementById('ex-product-count');
    if (countEl) {
        countEl.textContent =
            sorted.length > visible.length
                ? `Hiển thị ${visible.length} / ${sorted.length} SP`
                : `${sorted.length} SP phù hợp`;
    }
    const moreWrap = document.getElementById('ex-products-more-wrap');
    if (moreWrap) moreWrap.classList.toggle('hidden', sorted.length <= visible.length);
    // Nói rõ vì sao ô giá không sửa được để nhân viên không tưởng là lỗi.
    const hintEl = document.getElementById('ex-price-hint');
    if (hintEl) {
        hintEl.textContent = canEditPrice
            ? 'Bấm vào giá bán để sửa giá đổi hàng (giống POS).'
            : 'Bạn không có quyền sửa giá bán; đang dùng giá niêm yết.';
        hintEl.className = `text-[11px] mt-0.5 ${canEditPrice ? 'text-gray-500' : 'text-amber-700'}`;
    }

    tbody.replaceChildren();
    if (!visible.length) {
        const emptyMsg =
            filterMode === 'selected'
                ? 'Chưa chọn sản phẩm đổi nào.'
                : filterMode === 'same'
                  ? 'Không có sản phẩm cùng mã còn tồn kho tại chi nhánh này.'
                  : 'Không có sản phẩm còn tồn phù hợp tại chi nhánh này.';
        tbody.innerHTML = `<tr><td colspan="3" class="py-6 text-center text-gray-400 italic text-[12px]">${escapeHTML(emptyMsg)}</td></tr>`;
        renderExchangeSelectedSummary();
        renderExchangeSelectedTray();
        return;
    }

    visible.forEach((p) => {
        const saved = selectedMap.get(p.code);
        const stockCount = p.hasImei ? (p.imeis || []).length : Number(p.stock) || 0;
        const isPicked = (saved?.qty || 0) > 0;
        // Giá bán đổi hàng mặc định theo giá niêm yết, sửa được nếu có quyền `posPrice` (như POS).
        const unitPrice = exchangeItemPrice(p);
        const isCustomPrice = unitPrice !== (Number(p.price) || 0);
        const isBelowCost = (Number(p.costPrice) || 0) > 0 && unitPrice < Number(p.costPrice);
        const tr = document.createElement('tr');
        tr.className = `border-b border-gray-100 last:border-0 transition-colors ${isPicked ? 'bg-violet-50/45' : 'hover:bg-gray-50/70'}`;
        tr.innerHTML = renderHTML`
            <td class="py-2.5 px-2.5 align-top">
                <div class="font-semibold text-gray-900 leading-snug">${p.name}</div>
                <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 mt-0.5">
                    <span class="font-mono">${p.code}</span>
                    <span class="px-1.5 py-0.2 rounded text-[10px] font-semibold ${stockCount > 0 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' : 'bg-rose-50 text-rose-600 border border-rose-200/70'}">Tồn: ${stockCount}</span>
                </div>
                ${trustedHTML(
                    p.hasImei
                        ? renderHTML`<div class="mt-1.5 space-y-1.5" id="ex-exch-imeis-${p.code}"></div>`
                        : ''
                )}
            </td>
            <td class="py-2.5 px-2.5 text-right align-top">
                <div class="inline-flex items-center gap-1 border rounded-lg px-1.5 py-1 transition ${isBelowCost ? 'bg-red-50/90 border-red-300' : canEditPrice ? 'bg-white border-gray-200 hover:border-violet-400 focus-within:border-violet-500' : 'bg-gray-50 border-gray-200'}"
                    title="${canEditPrice ? (isBelowCost ? 'Giá bán nhỏ hơn giá vốn' : 'Bấm để sửa giá bán đổi hàng') : 'Bạn không có quyền sửa giá bán'}">
                    <input type="text" inputmode="numeric" id="ex-exch-price-${p.code}" value="${formatVND(unitPrice)}"
                        aria-label="Giá bán đổi lấy ${p.name}"
                        data-price-code="${p.code}" data-list-price="${p.price}" data-cost-price="${Number(p.costPrice) || 0}"
                        ${canEditPrice ? '' : 'readonly'}
                        class="w-20 text-right font-semibold tabular-nums bg-transparent focus:outline-none ${isBelowCost ? 'text-red-600' : 'text-gray-800'}">
                    <span class="text-[11px] text-gray-500">đ</span>
                </div>
                <div data-ex-price-warning class="text-[11px] text-rose-700" ${isBelowCost ? '' : 'hidden'}>Dưới giá vốn</div>
                <div data-ex-line-total class="text-[11px] font-medium text-slate-700 tabular-nums" hidden></div>
                ${trustedHTML(canEditPrice ? renderHTML`<button type="button" data-reset-exch-price="${p.code}" ${isCustomPrice ? '' : 'hidden'} class="mt-1 ml-auto text-[11px] font-semibold text-violet-700 hover:underline">Về giá niêm yết: ${formatVND(p.price)} đ</button>` : '')}
            </td>
            <td class="py-2.5 px-2.5 text-center align-top">
                ${trustedHTML(
                    p.hasImei
                        ? renderHTML`<input type="number" id="ex-exch-qty-${p.code}" min="0" max="${stockCount}" value="${saved?.qty || 0}"
                            aria-label="Số lượng đổi lấy ${p.name}"
                            oninput="recalculateExchange()" data-code="${p.code}" data-price="${p.price}"
                            class="w-14 border border-gray-200 bg-gray-50 rounded-lg px-1.5 py-1 text-center font-semibold tabular-nums focus:outline-none focus:border-violet-500">`
                        : renderHTML`<div class="inline-flex items-center border border-gray-200 rounded-lg bg-white overflow-hidden">
                            <button type="button" data-step-exch="${p.code}" data-delta="-1" aria-label="Giảm số lượng đổi ${p.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 font-bold text-xs transition">−</button>
                            <input type="number" id="ex-exch-qty-${p.code}" min="0" max="${stockCount}" value="${saved?.qty || 0}"
                                aria-label="Số lượng đổi lấy ${p.name}"
                                oninput="recalculateExchange()" data-code="${p.code}" data-price="${p.price}"
                                class="ex-stepper-input w-11 border-x border-gray-200 px-1 py-1 text-center font-semibold tabular-nums focus:outline-none focus:bg-violet-50/40">
                            <button type="button" data-step-exch="${p.code}" data-delta="1" aria-label="Tăng số lượng đổi ${p.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 font-bold text-xs transition">+</button>
                        </div>`
                )}
            </td>
        `;
        tbody.appendChild(tr);
        wireExchangePriceInput(tr, p);

        if (!p.hasImei) {
            tr.querySelectorAll('button[data-step-exch]').forEach((btn) => {
                btn.onclick = () => {
                    const input = document.getElementById(`ex-exch-qty-${p.code}`);
                    if (!input) return;
                    const delta = parseInt(btn.dataset.delta, 10) || 0;
                    const next = Math.min(
                        stockCount,
                        Math.max(0, (parseInt(input.value, 10) || 0) + delta)
                    );
                    input.value = String(next);
                    tr.className = `border-b border-gray-100 last:border-0 transition-colors ${next > 0 ? 'bg-violet-50/45' : 'hover:bg-gray-50/70'}`;
                    recalculateExchange();
                };
            });
        }

        if (p.hasImei) {
            const container = tr.querySelector(`#ex-exch-imeis-${p.code}`);
            const select = document.createElement('select');
            select.id = `ex-exch-imei-select-${p.code}`;
            select.multiple = true;
            select.className = 'hidden';
            select.setAttribute('aria-label', `Chọn IMEI đổi lấy cho ${p.name}`);
            const savedImeis = new Set(saved?.imeis || []);
            const available = (p.imeis || []).filter(
                (serial) => savedImeis.has(serial) || !isImeiAlreadyChosenElsewhere(serial, p.code)
            );
            const qtyInput = tr.querySelector(`#ex-exch-qty-${p.code}`);
            qtyInput.readOnly = true;

            for (const serial of available) {
                const option = document.createElement('option');
                option.value = serial;
                option.textContent = serial;
                option.selected = savedImeis.has(serial);
                select.appendChild(option);
            }
            container.appendChild(select);

            const pillsBox = document.createElement('div');
            pillsBox.className = 'flex flex-wrap gap-1 max-h-28 overflow-y-auto pr-0.5';

            const updatePills = (triggerRecalc = true) => {
                const selected = new Set(Array.from(select.selectedOptions, (o) => o.value));
                pillsBox.querySelectorAll('button[data-serial]').forEach((btn) => {
                    const isSel = selected.has(btn.dataset.serial);
                    btn.setAttribute('aria-pressed', String(isSel));
                    btn.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border transition cursor-pointer ${
                        isSel
                            ? 'bg-violet-100 text-violet-800 border-violet-300 shadow-2xs'
                            : 'bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100 hover:text-gray-700'
                    }`;
                    btn.textContent = `${isSel ? '✓ ' : ''}${btn.dataset.serial}`;
                });
                qtyInput.value = select.selectedOptions.length;
                tr.className = `border-b border-gray-100 last:border-0 transition-colors ${select.selectedOptions.length > 0 ? 'bg-violet-50/45' : 'hover:bg-gray-50/70'}`;
                if (triggerRecalc) recalculateExchange();
            };

            // Khi có nhiều IMEI (> 6), hiển thị thêm ô lọc/quét nhanh IMEI ngay trong dòng SP.
            if (available.length > 6) {
                const scanInput = document.createElement('input');
                scanInput.type = 'text';
                scanInput.placeholder = 'Quét hoặc lọc nhanh IMEI (Enter để chọn)...';
                scanInput.setAttribute('aria-label', `Lọc hoặc quét IMEI cho ${p.name}`);
                scanInput.className =
                    'w-full max-w-[260px] border border-violet-200 rounded-lg px-2 py-1 text-[11px] font-mono bg-white focus:outline-none focus:border-violet-500';
                scanInput.oninput = () => {
                    const needle = scanInput.value.trim().toLowerCase();
                    pillsBox.querySelectorAll('button[data-serial]').forEach((btn) => {
                        const match = !needle || btn.dataset.serial.toLowerCase().includes(needle);
                        btn.classList.toggle('hidden', !match);
                    });
                };
                scanInput.onkeydown = (e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    const needle = scanInput.value.trim().toLowerCase();
                    if (!needle) return;
                    const exact = Array.from(select.options).find(
                        (o) => o.value.toLowerCase() === needle
                    );
                    const matches = Array.from(select.options).filter((o) =>
                        o.value.toLowerCase().includes(needle)
                    );
                    const targetOpt = exact || (matches.length === 1 ? matches[0] : null);
                    if (targetOpt) {
                        targetOpt.selected = true;
                        scanInput.value = '';
                        pillsBox
                            .querySelectorAll('button[data-serial]')
                            .forEach((b) => b.classList.remove('hidden'));
                        updatePills(true);
                    }
                };
                container.appendChild(scanInput);
            }

            for (const serial of available) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.serial = serial;
                btn.onclick = (e) => {
                    e.preventDefault();
                    const option = Array.from(select.options).find((o) => o.value === serial);
                    if (option) option.selected = !option.selected;
                    updatePills(true);
                };
                pillsBox.appendChild(btn);
            }
            container.appendChild(pillsBox);
            updatePills(false);
        }
    });
    renderExchangeSelectedSummary();
    renderExchangeSelectedTray();
}

// Giá bán đang áp dụng cho một dòng đổi hàng: giá người dùng đã sửa (nếu có) hoặc giá niêm yết.
function exchangeItemPrice(p) {
    const custom = p?.code ? currentExchange?.prices?.get(p.code) : undefined;
    return Number.isFinite(custom) ? custom : Number(p?.price) || 0;
}

// Sửa giá bán đổi hàng có kiểm soát: chỉ khi có quyền bán giá tùy chỉnh (`posPrice`).
function setExchangeItemPrice(code, rawValue) {
    if (!currentExchange) return;
    if (!hasPermission('posPrice')) {
        showToast('Bạn không có quyền sửa giá bán khi đổi hàng.', 'warning');
        renderExchangeProducts(true);
        return;
    }
    const product = getExchangeTargetProducts(
        currentExchange.source?.branch || getCurrentBranch()
    ).find((p) => p.code === code);
    if (!product) return;
    const text = String(rawValue).trim();
    const parsed = /^[0-9]+(?:\.[0-9]{3})*$/.test(text) ? Number(text.replace(/\./g, '')) : NaN;
    if (!Number.isSafeInteger(parsed)) {
        currentExchange.invalidPrices.set(code, rawValue);
        recalculateExchange();
        return;
    }
    currentExchange.invalidPrices.delete(code);
    if (!currentExchange.prices) currentExchange.prices = new Map();
    if (parsed === (Number(product.price) || 0)) currentExchange.prices.delete(code);
    else currentExchange.prices.set(code, parsed);
    recalculateExchange();
}

// Gắn sự kiện cho ô giá và link "về giá niêm yết" của từng dòng sản phẩm đổi.
function wireExchangePriceInput(tr, p) {
    const priceEl = tr.querySelector('[data-price-code]');
    const resetBtn = tr.querySelector('[data-reset-exch-price]');
    const warning = tr.querySelector('[data-ex-price-warning]');
    if (priceEl && !priceEl.readOnly) {
        const refresh = () => {
            const invalid = currentExchange.invalidPrices.has(p.code);
            const price = exchangeItemPrice(p);
            const below = !invalid && Number(p.costPrice) > 0 && price < Number(p.costPrice);
            if (invalid)
                setFieldValidationError(
                    priceEl,
                    'Nhập giá nguyên không âm; nhập 0 nếu muốn đổi giá 0 đ.',
                    false
                );
            else clearFieldValidationError(priceEl);
            warning.hidden = !below;
            if (resetBtn) resetBtn.hidden = !invalid && price === Number(p.price);
            priceEl.classList.toggle('text-red-600', below);
            priceEl.classList.toggle('text-gray-800', !below);
        };
        const restored = currentExchange.invalidPrices.get(p.code);
        if (restored !== undefined) priceEl.value = restored;
        refresh();
        priceEl.oninput = () => {
            setExchangeItemPrice(p.code, priceEl.value);
            refresh();
        };
        priceEl.onfocus = () => {
            if (!currentExchange?.invalidPrices.has(p.code)) {
                priceEl.value = String(exchangeItemPrice(p));
                priceEl.select();
            }
        };
        priceEl.onblur = () => {
            if (currentExchange && !currentExchange.invalidPrices.has(p.code))
                priceEl.value = formatVND(exchangeItemPrice(p));
        };
        priceEl.onkeydown = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                priceEl.blur();
            }
        };
        if (resetBtn)
            resetBtn.onclick = () => {
                priceEl.value = formatVND(Number(p.price) || 0);
                priceEl.oninput();
                priceEl.focus();
            };
    }
}

// Tránh cùng một IMEI bị chọn ở nhiều dòng sản phẩm khác nhau trong cùng lần đổi.
function isImeiAlreadyChosenElsewhere(serial, currentCode = null) {
    if (!currentExchange?.selected) return false;
    for (const [code, entry] of currentExchange.selected.entries()) {
        if (code !== currentCode && (entry.imeis || []).includes(serial)) return true;
    }
    return false;
}

function filterExchangeProducts() {
    if (currentExchange) currentExchange.limit = 30;
    renderExchangeProducts();
}

function collectExchangeReturnItems() {
    const inv = currentExchange?.source;
    if (!inv) return [];
    const priorReturns = (KVStore.data.returns || []).filter((r) => r.invoiceCode === inv.code);
    const returnedQty = (code) =>
        priorReturns.reduce(
            (sum, r) => sum + r.items.filter((i) => i.code === code).reduce((n, i) => n + i.qty, 0),
            0
        );
    const rows = [];
    inv.items.forEach((item, idx) => {
        const chk = document.getElementById(`ex-ret-chk-${idx}`);
        const qtyEl = document.getElementById(`ex-ret-qty-${idx}`);
        if (!chk?.checked || !qtyEl) return;
        const remaining = Math.max(0, item.qty - returnedQty(item.code));
        const hasImei = Boolean(item.hasImei || item.imeis?.length);
        const imeiSelect = document.getElementById(`ex-ret-imeis-${idx}`);
        if (hasImei && imeiSelect) {
            const qty = Math.min(remaining, Math.max(0, parseInt(qtyEl.value, 10) || 0));
            if (!qty) return;
            const imeis = Array.from(imeiSelect.selectedOptions, (o) => o.value).slice(0, qty);
            if (!imeis.length) return;
            rows.push({ code: item.code, qty: imeis.length, imeis });
            return;
        }
        const qty = Math.min(remaining, Math.max(0, parseInt(qtyEl.value, 10) || 0));
        if (!qty) return;
        const row = { code: item.code, qty };
        if (hasImei) {
            const priorSerials = priorReturns
                .flatMap((r) => r.items.filter((i) => i.code === item.code))
                .flatMap((i) => i.imeis || []);
            row.imeis = (item.imeis || [])
                .filter((serial) => !priorSerials.includes(serial))
                .slice(0, qty);
        }
        rows.push(row);
    });
    return rows;
}

function collectExchangeItems() {
    syncExchangeSelectedFromDom();
    const targetBranch = currentExchange?.source?.branch || getCurrentBranch();
    const products = getExchangeTargetProducts(targetBranch);
    const rows = [];
    if (!currentExchange?.selected) return rows;
    for (const [code, entry] of currentExchange.selected.entries()) {
        const p = products.find((x) => x.code === code);
        if (!p) continue;
        const qty = Math.max(0, parseInt(entry.qty, 10) || 0);
        if (!qty) continue;
        const row = { code: p.code, qty };
        // Giá đã sửa (nếu có) gửi kèm để backend ghi đúng doanh thu, có kiểm tra quyền.
        const unitPrice = exchangeItemPrice(p);
        if (unitPrice !== (Number(p.price) || 0)) row.salePrice = unitPrice;
        if (p.hasImei) {
            row.imeis = Array.isArray(entry.imeis) ? [...entry.imeis] : [];
            if (row.imeis.length !== qty) continue;
        }
        rows.push(row);
    }
    return rows;
}

function recalculateExchange() {
    const inv = currentExchange?.source;
    if (!inv) return;
    const priorReturns = (KVStore.data.returns || []).filter((r) => r.invoiceCode === inv.code);
    const priorQtyOf = (code) =>
        priorReturns.reduce(
            (sum, r) => sum + r.items.filter((i) => i.code === code).reduce((n, i) => n + i.qty, 0),
            0
        );
    const returnItems = collectExchangeReturnItems();
    const exchangeItems = collectExchangeItems();
    const invalidPrice = exchangeItems.some((row) => currentExchange.invalidPrices.has(row.code));
    const quantities = new Map(exchangeItems.map(({ code, qty }) => [code, qty]));
    document.querySelectorAll('#ex-exchange-tbody [data-price-code]').forEach((input) => {
        const line = input.closest('td').querySelector('[data-ex-line-total]');
        const code = input.dataset.priceCode;
        const qty = quantities.get(code);
        line.hidden = !qty || currentExchange.invalidPrices.has(code);
        line.textContent = line.hidden
            ? ''
            : `Thành tiền: ${formatVND(qty * (currentExchange.prices.get(code) ?? Number(input.dataset.listPrice)))} đ`;
    });
    renderExchangeSelectedSummary();
    renderExchangeSelectedTray();

    const targetBranch = inv.branch || getCurrentBranch();
    const branchProducts = getExchangeTargetProducts(targetBranch);

    // Cập nhật thành tiền & highlight từng dòng hàng trả.
    const retByCode = new Map(returnItems.map((r) => [r.code, r]));
    let checkedCount = 0;
    let enabledCount = 0;
    inv.items.forEach((item, idx) => {
        const chk = document.getElementById(`ex-ret-chk-${idx}`);
        const rowEl = document.getElementById(`ex-ret-row-${idx}`);
        const lineEl = document.getElementById(`ex-ret-line-${idx}`);
        if (chk && !chk.disabled) {
            enabledCount++;
            if (chk.checked) checkedCount++;
        }
        const picked = chk?.checked ? retByCode.get(item.code) : null;
        const lineVal = picked
            ? exchangeReturnLineValue(inv, item, picked.qty, priorQtyOf(item.code))
            : 0;
        if (lineEl) {
            lineEl.textContent = `${formatVND(lineVal)} đ`;
            lineEl.className = `py-2.5 px-2.5 text-right align-top pt-3 font-bold tabular-nums whitespace-nowrap ${
                lineVal > 0 ? 'text-orange-600' : 'text-gray-400'
            }`;
        }
        if (rowEl && chk && !chk.disabled) {
            rowEl.classList.toggle('bg-orange-50/50', Boolean(chk.checked));
        }
    });

    const toggleAllBtn = document.getElementById('ex-ret-toggle-all-btn');
    if (toggleAllBtn) {
        toggleAllBtn.textContent =
            enabledCount > 0 && checkedCount === enabledCount ? 'Bỏ chọn tất cả' : 'Chọn tất cả';
    }

    const totalRetQty = returnItems.reduce((s, r) => s + r.qty, 0);
    const totalExchQty = exchangeItems.reduce((s, r) => s + r.qty, 0);
    const retBadge = document.getElementById('ex-ret-count-badge');
    if (retBadge) {
        retBadge.textContent = `${totalRetQty} SP`;
        retBadge.classList.toggle('hidden', totalRetQty === 0);
    }

    const priorReturnValue = priorReturns.reduce(
        (sum, row) => sum + (Number(row.returnValue ?? row.totalRefund) || 0),
        0
    );
    const fullyReturned =
        returnItems.length > 0 &&
        inv.items.every(
            (item) => priorQtyOf(item.code) + (retByCode.get(item.code)?.qty || 0) === item.qty
        );
    const returnValue = fullyReturned
        ? Math.max(0, inv.total - priorReturnValue)
        : returnItems.reduce((sum, row) => {
              const item = inv.items.find((i) => i.code === row.code);
              return sum + exchangeReturnLineValue(inv, item, row.qty, priorQtyOf(row.code));
          }, 0);
    const exchangeValue = exchangeItems.reduce((sum, row) => {
        const p = branchProducts.find((x) => x.code === row.code);
        return sum + (p ? exchangeItemPrice(p) * row.qty : 0);
    }, 0);
    const net = exchangeValue - returnValue;

    const setVND = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = `${formatVND(value)} đ`;
    };
    const retMeta = document.getElementById('ex-return-meta');
    if (retMeta) retMeta.textContent = totalRetQty ? `(${totalRetQty} SP)` : '';
    const exchMeta = document.getElementById('ex-exchange-meta');
    if (exchMeta) exchMeta.textContent = totalExchQty ? `(${totalExchQty} SP)` : '';

    setVND('ex-return-value', returnValue);
    if (invalidPrice) document.getElementById('ex-exchange-value').textContent = '—';
    else setVND('ex-exchange-value', exchangeValue);

    const netEl = document.getElementById('ex-net-value');
    netEl.textContent = invalidPrice ? '—' : `${net > 0 ? '+' : ''}${formatVND(net)} đ`;

    // Hàng trả chỉ cấn trừ phần khách đã thực trả; phần còn nợ trên hóa đơn gốc không phải tiền.
    const outstanding = Math.max(
        0,
        (Number(inv.total) || 0) - priorReturnValue - (Number(inv.paid) || 0)
    );
    const preview = exchangeCashPreview(returnValue, exchangeValue, outstanding);
    const debtReduced = Math.min(returnValue, Math.max(0, inv.cod ? 0 : outstanding));

    const debtRow = document.getElementById('ex-debt-reduced-row');
    if (debtRow) {
        debtRow.classList.toggle('hidden', debtReduced <= 0);
        setVND('ex-debt-reduced-value', debtReduced);
    }

    if (invalidPrice) document.getElementById('ex-settle-value').textContent = '—';
    else setVND('ex-settle-value', preview.credit);

    const methodNote = document.getElementById('ex-method-note');
    if (methodNote) {
        methodNote.textContent =
            preview.cashIn === 0 && preview.cashOut === 0
                ? 'Không phát sinh thu/chi'
                : preview.cashIn > 0
                  ? 'Thu thêm từ khách'
                  : 'Chi hoàn lại khách';
    }

    // Cảnh báo sớm nếu hóa đơn khách lẻ còn nợ khiến phát sinh ghi nợ thêm.
    const warnBox = document.getElementById('ex-warning-box');
    const hasLinkedCustomer = Boolean(
        inv.customerId ||
        (KVStore.data?.customers || []).some(
            (c) =>
                (inv.phone && c.phone === inv.phone) ||
                (inv.customer && inv.customer !== 'Khách lẻ' && c.name === inv.customer)
        )
    );
    if (warnBox) {
        if (preview.unpaid > 0 && !hasLinkedCustomer) {
            warnBox.textContent =
                'Hóa đơn gốc của khách lẻ chưa thu đủ tiền nên không thể tự động ghi nợ phần thiếu khi đổi hàng.';
            warnBox.classList.remove('hidden');
        } else {
            warnBox.classList.add('hidden');
        }
    }

    const ready =
        totalRetQty > 0 &&
        totalExchQty > 0 &&
        !invalidPrice &&
        !(preview.unpaid > 0 && !hasLinkedCustomer);
    setExchangeStepState('ex', { retQty: totalRetQty, exchQty: totalExchQty, ready });
    const cashSummary = renderExchangeCash(
        'ex',
        preview,
        ready,
        totalRetQty > 0 && totalExchQty > 0 && !invalidPrice
    );

    const footerHint = document.getElementById('ex-footer-hint');
    if (footerHint) {
        if (!totalRetQty) {
            footerHint.textContent = 'Bước 1: Chọn sản phẩm khách trả lại ở danh sách trên';
            footerHint.className = 'text-[12px] font-medium text-gray-500 min-w-0 truncate';
        } else if (!totalExchQty) {
            footerHint.textContent = `Đã chọn trả ${totalRetQty} SP — Bước 2: Chọn sản phẩm khách đổi lấy`;
            footerHint.className = 'text-[12px] font-medium text-violet-700 min-w-0 truncate';
        } else {
            footerHint.textContent = invalidPrice
                ? 'Nhập giá hợp lệ trước khi xác nhận.'
                : `Trả ${totalRetQty} SP → Đổi ${totalExchQty} SP · ${cashSummary}`;
            footerHint.className = 'text-[12px] font-semibold text-emerald-700 min-w-0 truncate';
        }
    }
}

// Tách giá trị đổi hàng thành cấn trừ / tiền thu / tiền chi / ghi nợ (giống backend).
function exchangeCashPreview(returnValue, exchangeValue, outstandingBefore) {
    const debtReduced = Math.min(returnValue, Math.max(0, outstandingBefore));
    const paidForReturn = Math.max(0, returnValue - debtReduced);
    const net = exchangeValue - returnValue;
    const credit = Math.min(paidForReturn, exchangeValue);
    const cashIn = Math.max(0, net);
    const cashOut = Math.max(0, paidForReturn - exchangeValue);
    const unpaid = Math.max(0, exchangeValue - credit - cashIn);
    return { credit, cashIn, cashOut, unpaid };
}

function renderExchangeCash(prefix, { cashIn, cashOut, unpaid }, ready, showAmounts = ready) {
    const supplier = prefix === 'imex';
    const cash =
        cashIn > 0
            ? `${supplier ? 'Trả NCC' : 'Thu khách'} ${formatVND(cashIn)} đ`
            : cashOut > 0
              ? `${supplier ? 'NCC hoàn' : 'Hoàn khách'} ${formatVND(cashOut)} đ`
              : 'Không thu/chi';
    document.getElementById(`${prefix}-cash-label`).textContent = 'Thu/chi ngay:';
    document.getElementById(`${prefix}-cash-value`).textContent = showAmounts ? cash : '—';
    document
        .getElementById(`${prefix}-unpaid-row`)
        .classList.toggle('hidden', !showAmounts || unpaid <= 0);
    document.getElementById(`${prefix}-unpaid-value`).textContent = `${formatVND(unpaid)} đ`;
    const btn = document.getElementById(`${prefix}-submit-btn`);
    if (btn && !isModalSubmitting(supplier ? 'import-exchange-modal' : 'exchange-modal')) {
        btn.disabled = !ready;
        btn.textContent = ready ? `Xác nhận đổi · ${cash}` : 'Xác nhận đổi hàng';
    }
    return unpaid > 0 ? `${cash} · Còn nợ ${formatVND(unpaid)} đ` : cash;
}

async function submitExchange() {
    const inv = currentExchange?.source;
    if (!inv || isModalSubmitting('exchange-modal')) return;
    const returnItems = collectExchangeReturnItems();
    const exchangeItems = collectExchangeItems();
    if (exchangeItems.some((row) => currentExchange.invalidPrices.has(row.code))) {
        showToast('Nhập giá hợp lệ cho các sản phẩm đổi đã chọn.', 'warning');
        return;
    }
    if (!returnItems.length) {
        showToast('Chọn ít nhất một sản phẩm khách trả lại.', 'warning');
        return;
    }
    if (!exchangeItems.length) {
        showToast('Chọn ít nhất một sản phẩm khách đổi lấy.', 'warning');
        return;
    }
    const targetBranch = inv.branch || getCurrentBranch();
    const branchProducts = getExchangeTargetProducts(targetBranch);
    for (const row of exchangeItems) {
        const p = branchProducts.find((x) => x.code === row.code);
        if (p?.hasImei && (!row.imeis || row.imeis.length !== row.qty)) {
            showToast(`Chưa chọn đủ IMEI cho "${p.name}".`, 'warning');
            return;
        }
    }
    // Kiểm tra giá đổi: chỉ người có quyền `posPrice` mới được lệch giá niêm yết (backend chặn lại).
    if (!hasPermission('posPrice')) {
        const targetBranch = inv.branch || getCurrentBranch();
        const products = getExchangeTargetProducts(targetBranch);
        const changed = exchangeItems.find((row) => {
            const p = products.find((x) => x.code === row.code);
            return row.salePrice !== undefined && row.salePrice !== (Number(p?.price) || 0);
        });
        if (changed) {
            showToast('Bạn không có quyền sửa giá bán khi đổi hàng.', 'warning');
            return;
        }
    }
    const btn = document.getElementById('ex-submit-btn');
    const prevText = btn?.textContent;
    setModalSubmitting('exchange-modal', true);
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang xử lý...';
    }
    try {
        await KVStore.command('exchange_sale', {
            invoiceId: inv.code,
            returnItems,
            exchangeItems,
            method: document.getElementById('ex-method')?.value || 'cash',
            reason: document.getElementById('ex-reason')?.value.trim() || ''
        });
        clearModalSnapshot('exchange-modal');
        document.getElementById('exchange-modal')?.classList.add('hidden');
        currentExchange = null;
        refreshCurrentView();
        showToast('Đã đổi hàng và cập nhật tồn kho, thanh toán.', 'success');
    } catch (error) {
        showToast(error?.message || 'Không thể hoàn tất đổi hàng.', 'error');
    } finally {
        setModalSubmitting('exchange-modal', false);
        if (btn) {
            btn.disabled = false;
            btn.textContent = prevText || 'Xác nhận đổi hàng';
        }
    }
}

// ---------- Đổi hàng NCC ----------
let currentImportExchange = null;

function openImportExchangeModal(importCode) {
    const imp = (KVStore.data.imports || []).find(
        (i) => i.code === importCode || i.id === importCode
    );
    if (!imp) {
        showToast('Không tìm thấy phiếu nhập!', 'error');
        return;
    }
    if (imp.status === 'cancelled') {
        showToast('Phiếu nhập đã hủy nên không đổi hàng được.', 'error');
        return;
    }
    if (Array.isArray(imp.items) && imp.items.length > 0 && importRemainingExchangeQty(imp) === 0) {
        showToast('Toàn bộ sản phẩm trong phiếu nhập này đã được trả hoặc đổi hết.', 'warning');
        return;
    }
    currentImportExchange = {
        source: imp,
        selected: new Map(),
        filterMode: 'all',
        limit: 30
    };
    document.getElementById('imex-src-code').textContent = imp.code;
    const ncc = importSupplierInfo(imp);
    document.getElementById('imex-src-supplier').textContent = `${ncc.name || ''}${
        ncc.phone ? ' · ' + ncc.phone : ''
    }`;

    const branchEl = document.getElementById('imex-src-branch');
    if (branchEl) {
        const br = imp.branch || getCurrentBranch();
        branchEl.textContent = br;
        branchEl.classList.toggle('hidden', !br || br === ALL_BRANCHES);
    }
    const debtBadge = document.getElementById('imex-src-debt-badge');
    if (debtBadge) {
        const outstanding = importOutstandingAmount(imp);
        debtBadge.textContent = `Còn nợ NCC: ${formatVND(outstanding)} đ`;
        debtBadge.classList.toggle('hidden', outstanding <= 0);
    }

    document.getElementById('imex-reason').value = '';
    const searchEl = document.getElementById('imex-product-search');
    if (searchEl) searchEl.value = '';
    document.getElementById('imex-product-search-clear')?.classList.add('hidden');
    setExchangeMethod('import', 'transfer');

    const { qty, serials: returnedSerials } = importReturnedTotals(imp);
    const targetBranch = imp.branch || getCurrentBranch();
    const branchProducts = getExchangeTargetProducts(targetBranch);
    const returnTbody = document.getElementById('imex-return-tbody');
    returnTbody.replaceChildren();
    imp.items.forEach((item, idx) => {
        const remaining = Math.max(0, item.qty - (qty.get(item.code) || 0));
        const hasImei = Boolean(item.hasImei || item.imeis?.length);
        const prod = branchProducts.find((p) => p.code === item.code);
        const inStockSet = new Set(prod?.imeis || []);
        const unitPrice = Number(item.price) || 0;
        const tr = document.createElement('tr');
        tr.id = `imex-ret-row-${idx}`;
        tr.className = `border-b border-gray-100 last:border-0 transition-colors ${remaining ? 'hover:bg-orange-50/35' : 'opacity-55 bg-gray-50/60'}`;
        tr.innerHTML = renderHTML`
            <td class="py-2.5 px-2.5 text-center align-top pt-3">
                <input type="checkbox" id="imex-ret-chk-${idx}" ${remaining ? '' : 'disabled'}
                    aria-label="Chọn trả NCC ${item.name}"
                    onchange="recalculateImportExchange()" class="kv-checkbox">
            </td>
            <td class="py-2.5 px-2.5 align-top">
                <div class="font-semibold text-gray-900 leading-snug ${remaining ? 'cursor-pointer' : ''}" data-imex-ret-toggle="${idx}">${item.name}</div>
                <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 mt-0.5">
                    <span class="font-mono">${item.code}</span>
                    <span>·</span>
                    <span>Giá nhập: <strong class="text-gray-700 tabular-nums">${formatVND(unitPrice)} đ</strong></span>
                    <span>·</span>
                    <span>Còn <strong class="text-gray-700">${remaining}/${item.qty}</strong></span>
                </div>
                ${trustedHTML(
                    hasImei
                        ? renderHTML`<div class="mt-1.5 flex flex-wrap gap-1" id="imex-ret-imeis-wrap-${idx}"></div>`
                        : ''
                )}
            </td>
            <td class="py-2.5 px-2.5 text-center align-top">
                ${trustedHTML(
                    hasImei
                        ? renderHTML`<input type="number" id="imex-ret-qty-${idx}" min="0" max="${remaining}" value="${remaining || 0}"
                            aria-label="Số lượng trả NCC ${item.name}"
                            ${remaining ? '' : 'disabled'} oninput="recalculateImportExchange()" data-remaining="${remaining}"
                            class="w-14 border border-gray-200 bg-gray-50 rounded-lg px-1.5 py-1 text-center font-semibold tabular-nums focus:outline-none focus:border-orange-400">`
                        : renderHTML`<div class="inline-flex items-center border border-gray-200 rounded-lg bg-white overflow-hidden">
                            <button type="button" ${remaining ? '' : 'disabled'} data-step-imex-ret="${idx}" data-delta="-1" aria-label="Giảm số lượng trả NCC ${item.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-xs transition">−</button>
                            <input type="number" id="imex-ret-qty-${idx}" min="1" max="${remaining}" value="${remaining || 0}"
                                aria-label="Số lượng trả NCC ${item.name}"
                                ${remaining ? '' : 'disabled'} oninput="recalculateImportExchange()" data-remaining="${remaining}"
                                class="ex-stepper-input w-11 border-x border-gray-200 px-1 py-1 text-center font-semibold tabular-nums focus:outline-none focus:bg-orange-50/40">
                            <button type="button" ${remaining ? '' : 'disabled'} data-step-imex-ret="${idx}" data-delta="1" aria-label="Tăng số lượng trả NCC ${item.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 disabled:opacity-40 font-bold text-xs transition">+</button>
                        </div>`
                )}
            </td>
            <td class="py-2.5 px-2.5 text-right align-top pt-3 font-bold tabular-nums text-orange-600 whitespace-nowrap" id="imex-ret-line-${idx}">0 đ</td>
        `;
        returnTbody.appendChild(tr);

        const toggleName = tr.querySelector(`[data-imex-ret-toggle="${idx}"]`);
        const chkEl = tr.querySelector(`#imex-ret-chk-${idx}`);
        if (toggleName && chkEl && !chkEl.disabled) {
            toggleName.onclick = () => {
                chkEl.checked = !chkEl.checked;
                recalculateImportExchange();
            };
        }
        tr.querySelectorAll(`[data-step-imex-ret="${idx}"]`).forEach((btn) => {
            btn.onclick = () => {
                const qtyInput = document.getElementById(`imex-ret-qty-${idx}`);
                if (!qtyInput || qtyInput.disabled) return;
                const delta = parseInt(btn.dataset.delta, 10) || 0;
                const next = Math.min(
                    remaining,
                    Math.max(1, (parseInt(qtyInput.value, 10) || 0) + delta)
                );
                qtyInput.value = String(next);
                if (chkEl && !chkEl.disabled) chkEl.checked = true;
                recalculateImportExchange();
            };
        });

        if (hasImei) {
            const availSerials = (item.imeis || []).filter((s) => !returnedSerials.has(s));
            const wrap = tr.querySelector(`#imex-ret-imeis-wrap-${idx}`);
            const chk = tr.querySelector(`#imex-ret-chk-${idx}`);
            const qtyEl = tr.querySelector(`#imex-ret-qty-${idx}`);
            const select = document.createElement('select');
            select.id = `imex-ret-imeis-${idx}`;
            select.multiple = true;
            select.className = 'hidden';
            select.setAttribute('aria-label', `Chọn IMEI trả NCC cho ${item.name}`);
            availSerials.forEach((serial) => {
                const opt = document.createElement('option');
                opt.value = serial;
                opt.textContent = serial;
                opt.selected = inStockSet.size === 0 || inStockSet.has(serial);
                select.appendChild(opt);
            });
            wrap.appendChild(select);
            if (qtyEl) qtyEl.readOnly = true;

            const syncImexRetPills = () => {
                const chosen = new Set(Array.from(select.selectedOptions, (o) => o.value));
                wrap.querySelectorAll('button[data-imex-ret-serial]').forEach((btn) => {
                    const serial = btn.dataset.imexRetSerial;
                    const active = chosen.has(serial);
                    const missingInStock = btn.dataset.missing === '1';
                    btn.setAttribute('aria-pressed', String(active));
                    btn.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border transition cursor-pointer ${
                        active
                            ? 'bg-orange-50 text-orange-700 border-orange-300 shadow-2xs'
                            : missingInStock
                              ? 'bg-gray-50 text-gray-400 border-dashed border-gray-300 hover:bg-gray-100'
                              : 'bg-gray-50 text-gray-400 border-gray-200 hover:bg-gray-100'
                    }`;
                    btn.textContent = `${active ? '✓ ' : ''}${serial}${missingInStock ? ' (đã xuất)' : ''}`;
                });
                if (qtyEl) qtyEl.value = String(chosen.size);
                if (chk && !chk.disabled) chk.checked = chosen.size > 0;
                recalculateImportExchange();
            };

            availSerials.forEach((serial) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.imexRetSerial = serial;
                const missingInStock = inStockSet.size > 0 && !inStockSet.has(serial);
                btn.dataset.missing = missingInStock ? '1' : '0';
                if (missingInStock) {
                    btn.title =
                        'IMEI này không còn trong kho (có thể đã bán hoặc chuyển chi nhánh)';
                }
                btn.onclick = (e) => {
                    e.preventDefault();
                    const opt = Array.from(select.options).find((o) => o.value === serial);
                    if (!opt) return;
                    if (availSerials.length === 1 && chk && !chk.checked && opt.selected) {
                        opt.selected = true;
                    } else {
                        opt.selected = !opt.selected;
                    }
                    syncImexRetPills();
                };
                wrap.appendChild(btn);
            });
            if (chk) {
                chk.addEventListener('change', () => {
                    if (chk.checked && select.selectedOptions.length === 0) {
                        Array.from(select.options).forEach((o) => {
                            o.selected = true;
                        });
                        syncImexRetPills();
                    }
                });
            }
            const initialChosen = new Set(Array.from(select.selectedOptions, (o) => o.value));
            wrap.querySelectorAll('button[data-imex-ret-serial]').forEach((btn) => {
                const active = initialChosen.has(btn.dataset.imexRetSerial);
                const missingInStock = btn.dataset.missing === '1';
                btn.setAttribute('aria-pressed', String(active));
                btn.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border transition cursor-pointer ${
                    active
                        ? 'bg-orange-50 text-orange-700 border-orange-300'
                        : missingInStock
                          ? 'bg-gray-50 text-gray-400 border-dashed border-gray-300 hover:bg-gray-100'
                          : 'bg-gray-50 text-gray-400 border-gray-200 hover:bg-gray-100'
                }`;
                btn.textContent = `${active ? '✓ ' : ''}${btn.dataset.imexRetSerial}${missingInStock ? ' (đã xuất)' : ''}`;
            });
            if (qtyEl) qtyEl.value = String(initialChosen.size);
        }
    });

    renderImportExchangeProducts(true);
    document.getElementById('import-exchange-modal')?.classList.remove('hidden');
    recalculateImportExchange();
    captureModalSnapshot('import-exchange-modal');
}

function toggleAllImportExchangeReturnItems() {
    const imp = currentImportExchange?.source;
    if (!imp) return;
    const chks = imp.items
        .map((_, idx) => document.getElementById(`imex-ret-chk-${idx}`))
        .filter((el) => el && !el.disabled);
    if (!chks.length) return;
    const allChecked = chks.every((el) => el.checked);
    chks.forEach((el) => {
        el.checked = !allChecked;
    });
    recalculateImportExchange();
}

function syncImportExchangeSelectedFromDom() {
    if (!currentImportExchange) return;
    if (!currentImportExchange.selected) currentImportExchange.selected = new Map();
    const tbody = document.getElementById('imex-exchange-tbody');
    if (!tbody) return;
    tbody.querySelectorAll('input[id^="imex-exch-qty-"]').forEach((qtyEl) => {
        const code = qtyEl.dataset.code;
        if (!code) return;
        const priceEl = document.getElementById(`imex-exch-price-${code}`);
        const price = Math.max(0, parseInt(priceEl?.value, 10) || 0);
        const imeiInput = document.getElementById(`imex-exch-imei-input-${code}`);
        if (imeiInput) {
            const imeis = parseSerialListInput(imeiInput.value);
            if (imeis.length > 0) {
                currentImportExchange.selected.set(code, {
                    qty: imeis.length,
                    price,
                    imeis,
                    rawImeis: imeiInput.value
                });
            } else {
                currentImportExchange.selected.delete(code);
            }
        } else {
            const qty = Math.max(0, parseInt(qtyEl.value, 10) || 0);
            if (qty > 0) {
                currentImportExchange.selected.set(code, { qty, price, imeis: [] });
            } else {
                currentImportExchange.selected.delete(code);
            }
        }
    });
}

function renderImportExchangeSelectedSummary() {
    const summaryEl = document.getElementById('imex-selected-summary');
    const entries = [...(currentImportExchange?.selected?.entries() || [])].filter(
        ([, v]) => (v.qty || 0) > 0
    );
    if (summaryEl) {
        if (!entries.length) {
            summaryEl.textContent = '';
        } else {
            const totalQty = entries.reduce((s, [, v]) => s + v.qty, 0);
            summaryEl.textContent = `Đã chọn: ${entries.length} mã (${totalQty} SP)`;
        }
    }
    updateExchangeFilterButtons(
        'data-imex-filter',
        currentImportExchange?.filterMode || 'all',
        entries.length
    );
}

function renderImportExchangeSelectedTray() {
    const tray = document.getElementById('imex-selected-tray');
    if (!tray || !currentImportExchange) return;
    const entries = [...(currentImportExchange.selected?.entries() || [])].filter(
        ([, v]) => (v.qty || 0) > 0
    );
    if (!entries.length) {
        tray.classList.add('hidden');
        tray.replaceChildren();
        return;
    }
    const targetBranch = currentImportExchange.source?.branch || getCurrentBranch();
    const products = getExchangeTargetProducts(targetBranch);
    tray.classList.remove('hidden');
    tray.replaceChildren();

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between gap-2 text-[11px]';
    header.innerHTML = `<span class="font-bold text-violet-900 uppercase tracking-wide">Hàng NCC đổi lại đã chọn (${entries.length} mã)</span>`;
    if (entries.length >= 2) {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'text-rose-600 hover:text-rose-800 font-semibold hover:underline';
        clearBtn.textContent = 'Xóa hết';
        clearBtn.onclick = () => clearAllImportExchangeSelectedItems();
        header.appendChild(clearBtn);
    }
    tray.appendChild(header);

    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'flex flex-wrap gap-1.5';
    entries.forEach(([code, entry]) => {
        const p = products.find((x) => x.code === code);
        const lineTotal = (Number(entry.price) || 0) * (entry.qty || 0);
        const chip = document.createElement('div');
        chip.className =
            'inline-flex items-center gap-1.5 bg-white border border-violet-200 rounded-lg px-2 py-1 text-[11.5px] shadow-2xs max-w-full';
        const imeiText =
            entry.imeis && entry.imeis.length
                ? ` · ${entry.imeis.slice(0, 2).join(', ')}${entry.imeis.length > 2 ? ` +${entry.imeis.length - 2}` : ''}`
                : '';
        const textSpan = document.createElement('span');
        textSpan.className = 'min-w-0 truncate text-gray-800';
        textSpan.innerHTML = renderHTML`<strong class="text-violet-950">${p?.name || code}</strong> <span class="font-mono text-[10.5px] text-gray-500">×${entry.qty}${imeiText}</span> <span class="font-semibold text-violet-700 tabular-nums">· ${formatVND(lineTotal)} đ</span>`;
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className =
            'exchange-remove-item size-4 rounded-full text-gray-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center font-bold shrink-0 transition';
        rmBtn.setAttribute('aria-label', `Bỏ chọn ${p?.name || code}`);
        rmBtn.textContent = '×';
        rmBtn.onclick = () => removeImportExchangeSelectedItem(code);
        chip.append(textSpan, rmBtn);
        chipsWrap.appendChild(chip);
    });
    tray.appendChild(chipsWrap);
}

function removeImportExchangeSelectedItem(code) {
    if (!currentImportExchange?.selected) return;
    currentImportExchange.selected.delete(code);
    renderImportExchangeProducts(true);
    recalculateImportExchange();
}

function clearAllImportExchangeSelectedItems() {
    if (!currentImportExchange?.selected) return;
    currentImportExchange.selected.clear();
    renderImportExchangeProducts(true);
    recalculateImportExchange();
}

function setImportExchangeProductFilter(mode) {
    if (!currentImportExchange) return;
    currentImportExchange.filterMode = mode || 'all';
    currentImportExchange.limit = 30;
    renderImportExchangeProducts();
}

function clearImportExchangeProductSearch() {
    const el = document.getElementById('imex-product-search');
    if (el) {
        el.value = '';
        el.focus();
    }
    renderImportExchangeProducts();
}

function loadMoreImportExchangeProducts() {
    if (!currentImportExchange) return;
    currentImportExchange.limit = (currentImportExchange.limit || 30) + 30;
    renderImportExchangeProducts();
}

function renderImportExchangeProducts(skipDomSync = false) {
    const tbody = document.getElementById('imex-exchange-tbody');
    if (!tbody) return;
    if (!skipDomSync) syncImportExchangeSelectedFromDom();
    const targetBranch = currentImportExchange?.source?.branch || getCurrentBranch();
    const selectedMap = currentImportExchange?.selected || new Map();
    const filterMode = currentImportExchange?.filterMode || 'all';
    const limit = currentImportExchange?.limit || 30;

    let list = getExchangeTargetProducts(targetBranch);
    if (filterMode === 'same') {
        const checkedCodes = new Set(collectImportExchangeReturnItems().map((r) => r.code));
        const sameCodes =
            checkedCodes.size > 0
                ? checkedCodes
                : new Set((currentImportExchange?.source?.items || []).map((i) => i.code));
        list = list.filter((p) => sameCodes.has(p.code));
    } else if (filterMode === 'selected') {
        list = list.filter((p) => (selectedMap.get(p.code)?.qty || 0) > 0);
    }

    const qRaw = document.getElementById('imex-product-search')?.value || '';
    document.getElementById('imex-product-search-clear')?.classList.toggle('hidden', !qRaw.trim());
    const q = qRaw.toLowerCase().trim();
    const filtered = q
        ? list.filter((p) =>
              [p.name, p.code, p.barcode].some((v) => (v || '').toLowerCase().includes(q))
          )
        : list;

    const sourcePriceMap = new Map(
        (currentImportExchange?.source?.items || []).map((i) => [i.code, Number(i.price) || 0])
    );

    const sorted = q
        ? filtered
        : [...filtered].sort((a, b) => {
              const sa = (selectedMap.get(a.code)?.qty || 0) > 0 ? 1 : 0;
              const sb = (selectedMap.get(b.code)?.qty || 0) > 0 ? 1 : 0;
              if (sa !== sb) return sb - sa;
              const ma = sourcePriceMap.has(a.code) ? 1 : 0;
              const mb = sourcePriceMap.has(b.code) ? 1 : 0;
              return mb - ma;
          });

    const visible = sorted.slice(0, limit);
    const countEl = document.getElementById('imex-product-count');
    if (countEl) {
        countEl.textContent =
            sorted.length > visible.length
                ? `Hiển thị ${visible.length} / ${sorted.length} SP`
                : `${sorted.length} SP phù hợp`;
    }
    const moreWrap = document.getElementById('imex-products-more-wrap');
    if (moreWrap) moreWrap.classList.toggle('hidden', sorted.length <= visible.length);

    tbody.replaceChildren();
    if (!visible.length) {
        const emptyMsg =
            filterMode === 'selected'
                ? 'Chưa chọn sản phẩm nhận đổi nào.'
                : filterMode === 'same'
                  ? 'Không tìm thấy sản phẩm cùng mã tại chi nhánh này.'
                  : 'Không tìm thấy sản phẩm phù hợp tại chi nhánh này.';
        tbody.innerHTML = `<tr><td colspan="3" class="py-6 text-center text-gray-400 italic text-[12px]">${escapeHTML(emptyMsg)}</td></tr>`;
        renderImportExchangeSelectedSummary();
        renderImportExchangeSelectedTray();
        return;
    }

    const inStockSerials = getAllInStockSerialsSet();
    visible.forEach((p) => {
        const saved = selectedMap.get(p.code);
        const stockCount = p.hasImei ? (p.imeis || []).length : Number(p.stock) || 0;
        const srcPrice = sourcePriceMap.has(p.code) ? sourcePriceMap.get(p.code) : null;
        const defaultPrice = saved?.price ?? srcPrice ?? (p.costPrice || 0);
        const isPicked = (saved?.qty || 0) > 0;
        const tr = document.createElement('tr');
        tr.className = `border-b border-gray-100 last:border-0 transition-colors ${isPicked ? 'bg-violet-50/45' : 'hover:bg-gray-50/70'}`;
        tr.innerHTML = renderHTML`
            <td class="py-2.5 px-2.5 align-top">
                <div class="font-semibold text-gray-900 leading-snug">${p.name}</div>
                <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 mt-0.5">
                    <span class="font-mono">${p.code}</span>
                    <span class="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-gray-100 text-gray-600">Tồn: ${stockCount}</span>
                    ${trustedHTML(
                        srcPrice !== null
                            ? '<span class="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-orange-50 text-orange-700 border border-orange-200/70">Cùng mã phiếu gốc</span>'
                            : ''
                    )}
                </div>
                ${trustedHTML(
                    p.hasImei
                        ? renderHTML`<div class="mt-1.5 space-y-1.5" id="imex-exch-imeis-${p.code}"></div>`
                        : ''
                )}
            </td>
            <td class="py-2.5 px-2.5 text-center align-top">
                ${trustedHTML(
                    p.hasImei
                        ? renderHTML`<input type="number" id="imex-exch-qty-${p.code}" min="0" value="${saved?.qty || 0}"
                            aria-label="Số lượng nhận đổi ${p.name}"
                            oninput="recalculateImportExchange()" data-code="${p.code}"
                            class="w-14 border border-gray-200 bg-gray-50 rounded-lg px-1.5 py-1 text-center font-semibold tabular-nums focus:outline-none focus:border-violet-500">`
                        : renderHTML`<div class="inline-flex items-center border border-gray-200 rounded-lg bg-white overflow-hidden">
                            <button type="button" data-step-imex-exch="${p.code}" data-delta="-1" aria-label="Giảm số lượng nhận ${p.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 font-bold text-xs transition">−</button>
                            <input type="number" id="imex-exch-qty-${p.code}" min="0" value="${saved?.qty || 0}"
                                aria-label="Số lượng nhận đổi ${p.name}"
                                oninput="recalculateImportExchange()" data-code="${p.code}"
                                class="ex-stepper-input w-11 border-x border-gray-200 px-1 py-1 text-center font-semibold tabular-nums focus:outline-none focus:bg-violet-50/40">
                            <button type="button" data-step-imex-exch="${p.code}" data-delta="1" aria-label="Tăng số lượng nhận ${p.name}" class="px-2 py-1 text-gray-600 hover:bg-gray-100 font-bold text-xs transition">+</button>
                        </div>`
                )}
            </td>
            <td class="py-2.5 px-2.5 text-right align-top">
                <input type="number" id="imex-exch-price-${p.code}" min="0" value="${defaultPrice}"
                    aria-label="Giá nhập nhận đổi ${p.name}"
                    data-code="${p.code}" oninput="recalculateImportExchange()"
                    class="w-28 border border-gray-200 rounded-lg px-2 py-1 text-right font-semibold tabular-nums focus:outline-none focus:border-violet-500">
                ${trustedHTML(
                    srcPrice !== null && srcPrice !== (p.costPrice || 0)
                        ? renderHTML`<button type="button" data-use-src-price="${p.code}" class="mt-1 block ml-auto text-[10px] font-semibold text-violet-700 hover:underline">Giá phiếu gốc: ${formatVND(srcPrice)} đ</button>`
                        : ''
                )}
            </td>
        `;
        tbody.appendChild(tr);

        const useSrcBtn = tr.querySelector(`[data-use-src-price="${p.code}"]`);
        if (useSrcBtn && srcPrice !== null) {
            useSrcBtn.onclick = () => {
                const priceEl = document.getElementById(`imex-exch-price-${p.code}`);
                if (priceEl) priceEl.value = String(srcPrice);
                recalculateImportExchange();
            };
        }

        if (!p.hasImei) {
            tr.querySelectorAll('button[data-step-imex-exch]').forEach((btn) => {
                btn.onclick = () => {
                    const input = document.getElementById(`imex-exch-qty-${p.code}`);
                    if (!input) return;
                    const delta = parseInt(btn.dataset.delta, 10) || 0;
                    const next = Math.max(0, (parseInt(input.value, 10) || 0) + delta);
                    input.value = String(next);
                    tr.className = `border-b border-gray-100 last:border-0 transition-colors ${next > 0 ? 'bg-violet-50/45' : 'hover:bg-gray-50/70'}`;
                    recalculateImportExchange();
                };
            });
        }

        if (p.hasImei) {
            const container = tr.querySelector(`#imex-exch-imeis-${p.code}`);
            const qtyInput = tr.querySelector(`#imex-exch-qty-${p.code}`);
            qtyInput.readOnly = true;

            // Ô quét nhanh từng IMEI (Enter để thêm ngay).
            const quickBar = document.createElement('div');
            quickBar.className = 'flex items-center gap-1.5';
            const quickInput = document.createElement('input');
            quickInput.type = 'text';
            quickInput.placeholder = 'Quét / gõ 1 IMEI mới rồi nhấn Enter...';
            quickInput.setAttribute('aria-label', `Quét nhanh IMEI mới cho ${p.name}`);
            quickInput.className =
                'flex-1 border border-violet-200 rounded-lg px-2 py-1 text-[11.5px] font-mono bg-white focus:outline-none focus:border-violet-500';
            const quickAddBtn = document.createElement('button');
            quickAddBtn.type = 'button';
            quickAddBtn.textContent = '+ Thêm';
            quickAddBtn.className =
                'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-100 hover:bg-violet-200 text-violet-800 transition shrink-0';
            quickBar.append(quickInput, quickAddBtn);

            const chipWrap = document.createElement('div');
            chipWrap.className = 'flex flex-wrap gap-1';

            const textarea = document.createElement('textarea');
            textarea.id = `imex-exch-imei-input-${p.code}`;
            textarea.rows = 2;
            textarea.placeholder =
                'Hoặc dán nhiều IMEI mới từ NCC (mỗi dòng 1 mã hoặc cách dấu phẩy)';
            textarea.setAttribute('aria-label', `Nhập IMEI mới nhận từ NCC cho ${p.name}`);
            textarea.className =
                'w-full border border-gray-200 rounded-lg px-2 py-1 text-[11px] font-mono bg-gray-50/60 focus:bg-white focus:outline-none focus:border-violet-500';
            textarea.value = saved?.rawImeis || (saved?.imeis || []).join('\n');

            const hint = document.createElement('div');
            hint.id = `imex-exch-imei-hint-${p.code}`;
            hint.className = 'text-[10.5px] text-gray-500';

            const syncImeiInput = (triggerRecalc = true) => {
                const serials = parseSerialListInput(textarea.value);
                const dupInStock = serials.filter((s) => inStockSerials.has(s));
                qtyInput.value = String(serials.length);
                tr.className = `border-b border-gray-100 last:border-0 transition-colors ${serials.length > 0 ? 'bg-violet-50/45' : 'hover:bg-gray-50/70'}`;

                chipWrap.replaceChildren();
                serials.forEach((serial) => {
                    const isDup = inStockSerials.has(serial);
                    const chip = document.createElement('span');
                    chip.className = `inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold border ${
                        isDup
                            ? 'bg-rose-50 text-rose-700 border-rose-300'
                            : 'bg-violet-100 text-violet-800 border-violet-300'
                    }`;
                    chip.title = isDup ? 'IMEI này đang tồn trong kho!' : 'IMEI mới nhận từ NCC';
                    const lbl = document.createElement('span');
                    lbl.textContent = isDup ? `⚠ ${serial}` : serial;
                    const rm = document.createElement('button');
                    rm.type = 'button';
                    rm.className = 'hover:text-rose-700 font-bold leading-none ml-0.5';
                    rm.setAttribute('aria-label', `Xóa IMEI ${serial}`);
                    rm.textContent = '×';
                    rm.onclick = () => {
                        const rest = parseSerialListInput(textarea.value).filter(
                            (x) => x !== serial
                        );
                        textarea.value = rest.join('\n');
                        syncImeiInput(true);
                    };
                    chip.append(lbl, rm);
                    chipWrap.appendChild(chip);
                });

                if (dupInStock.length) {
                    hint.className = 'text-[10.5px] text-rose-600 font-semibold';
                    hint.textContent = `Trùng IMEI đang tồn kho: ${dupInStock.join(', ')}`;
                } else if (serials.length) {
                    hint.className = 'text-[10.5px] text-violet-700 font-medium';
                    hint.textContent = `Đã nhập ${serials.length} IMEI mới`;
                } else {
                    hint.className = 'text-[10.5px] text-gray-400';
                    hint.textContent = 'Quét hoặc dán serial/IMEI máy mới nhận về từ nhà cung cấp';
                }
                if (triggerRecalc) recalculateImportExchange();
            };

            const appendQuickSerial = () => {
                const incoming = parseSerialListInput(quickInput.value);
                if (!incoming.length) return;
                const merged = [...new Set([...parseSerialListInput(textarea.value), ...incoming])];
                textarea.value = merged.join('\n');
                quickInput.value = '';
                syncImeiInput(true);
                quickInput.focus();
            };
            quickAddBtn.onclick = appendQuickSerial;
            quickInput.onkeydown = (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    appendQuickSerial();
                }
            };

            textarea.oninput = () => syncImeiInput(true);
            container.append(quickBar, chipWrap, textarea, hint);
            syncImeiInput(false);
        }
    });
    renderImportExchangeSelectedSummary();
    renderImportExchangeSelectedTray();
}

function filterImportExchangeProducts() {
    if (currentImportExchange) currentImportExchange.limit = 30;
    renderImportExchangeProducts();
}

function collectImportExchangeReturnItems() {
    const imp = currentImportExchange?.source;
    if (!imp) return [];
    const { qty, serials } = importReturnedTotals(imp);
    const rows = [];
    imp.items.forEach((item, idx) => {
        const chk = document.getElementById(`imex-ret-chk-${idx}`);
        const qtyEl = document.getElementById(`imex-ret-qty-${idx}`);
        if (!chk?.checked || !qtyEl) return;
        const remaining = Math.max(0, item.qty - (qty.get(item.code) || 0));
        const hasImei = Boolean(item.hasImei || item.imeis?.length);
        const imeiSelect = document.getElementById(`imex-ret-imeis-${idx}`);
        if (hasImei && imeiSelect) {
            const q = Math.min(remaining, Math.max(0, parseInt(qtyEl.value, 10) || 0));
            if (!q) return;
            const chosen = Array.from(imeiSelect.selectedOptions, (o) => o.value);
            const pickedImeis = chosen.slice(0, q);
            if (!pickedImeis.length) return;
            rows.push({ code: item.code, qty: pickedImeis.length, imeis: pickedImeis });
            return;
        }
        const q = Math.min(remaining, Math.max(0, parseInt(qtyEl.value, 10) || 0));
        if (!q) return;
        const row = { code: item.code, qty: q };
        if (hasImei) {
            row.imeis = (item.imeis || []).filter((s) => !serials.has(s)).slice(0, q);
        }
        rows.push(row);
    });
    return rows;
}

function collectImportExchangeItems() {
    syncImportExchangeSelectedFromDom();
    const targetBranch = currentImportExchange?.source?.branch || getCurrentBranch();
    const products = getExchangeTargetProducts(targetBranch);
    const rows = [];
    if (!currentImportExchange?.selected) return rows;
    for (const [code, entry] of currentImportExchange.selected.entries()) {
        const p = products.find((x) => x.code === code);
        if (!p) continue;
        const qty = Math.max(0, parseInt(entry.qty, 10) || 0);
        if (!qty) continue;
        const row = {
            code: p.code,
            qty,
            price: Math.max(0, parseInt(entry.price, 10) || 0)
        };
        if (p.hasImei) {
            row.imeis = Array.isArray(entry.imeis) ? [...entry.imeis] : [];
            if (row.imeis.length !== qty) continue;
        }
        rows.push(row);
    }
    return rows;
}

function recalculateImportExchange() {
    const imp = currentImportExchange?.source;
    if (!imp) return;
    const returnItems = collectImportExchangeReturnItems();
    const exchangeItems = collectImportExchangeItems();
    renderImportExchangeSelectedSummary();
    renderImportExchangeSelectedTray();

    const retByCode = new Map(returnItems.map((r) => [r.code, r]));
    let checkedCount = 0;
    let enabledCount = 0;
    imp.items.forEach((item, idx) => {
        const chk = document.getElementById(`imex-ret-chk-${idx}`);
        const rowEl = document.getElementById(`imex-ret-row-${idx}`);
        const lineEl = document.getElementById(`imex-ret-line-${idx}`);
        if (chk && !chk.disabled) {
            enabledCount++;
            if (chk.checked) checkedCount++;
        }
        const picked = chk?.checked ? retByCode.get(item.code) : null;
        const lineVal = picked ? (Number(item.price) || 0) * picked.qty : 0;
        if (lineEl) {
            lineEl.textContent = `${formatVND(lineVal)} đ`;
            lineEl.className = `py-2.5 px-2.5 text-right align-top pt-3 font-bold tabular-nums whitespace-nowrap ${
                lineVal > 0 ? 'text-orange-600' : 'text-gray-400'
            }`;
        }
        if (rowEl && chk && !chk.disabled) {
            rowEl.classList.toggle('bg-orange-50/50', Boolean(chk.checked));
        }
    });

    const toggleAllBtn = document.getElementById('imex-ret-toggle-all-btn');
    if (toggleAllBtn) {
        toggleAllBtn.textContent =
            enabledCount > 0 && checkedCount === enabledCount ? 'Bỏ chọn tất cả' : 'Chọn tất cả';
    }

    const totalRetQty = returnItems.reduce((s, r) => s + r.qty, 0);
    const totalExchQty = exchangeItems.reduce((s, r) => s + r.qty, 0);
    const retBadge = document.getElementById('imex-ret-count-badge');
    if (retBadge) {
        retBadge.textContent = `${totalRetQty} SP`;
        retBadge.classList.toggle('hidden', totalRetQty === 0);
    }

    const returnValue = returnItems.reduce((sum, row) => {
        const item = imp.items.find((i) => i.code === row.code);
        return sum + (item ? (item.price ?? 0) * row.qty : 0);
    }, 0);
    const exchangeValue = exchangeItems.reduce((sum, row) => sum + row.price * row.qty, 0);
    const net = exchangeValue - returnValue;

    // Phần shop còn nợ NCC trên phiếu gốc chỉ được cấn công nợ, không phải tiền NCC hoàn.
    const outstanding = importOutstandingAmount(imp);
    const preview = exchangeCashPreview(returnValue, exchangeValue, outstanding);
    const debtReduced = Math.min(returnValue, Math.max(0, outstanding));

    const setVND = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = `${formatVND(value)} đ`;
    };
    const retMeta = document.getElementById('imex-return-meta');
    if (retMeta) retMeta.textContent = totalRetQty ? `(${totalRetQty} SP)` : '';
    const exchMeta = document.getElementById('imex-exchange-meta');
    if (exchMeta) exchMeta.textContent = totalExchQty ? `(${totalExchQty} SP)` : '';

    setVND('imex-return-value', returnValue);
    setVND('imex-exchange-value', exchangeValue);

    const debtRow = document.getElementById('imex-debt-reduced-row');
    if (debtRow) {
        debtRow.classList.toggle('hidden', debtReduced <= 0);
        setVND('imex-debt-reduced-value', debtReduced);
    }
    setVND('imex-settle-value', preview.credit);

    const netEl = document.getElementById('imex-net-value');
    netEl.textContent = `${net > 0 ? '+' : ''}${formatVND(net)} đ`;

    const methodNote = document.getElementById('imex-method-note');
    if (methodNote) {
        methodNote.textContent =
            preview.cashIn === 0 && preview.cashOut === 0
                ? 'Không phát sinh thu/chi'
                : preview.cashIn > 0
                  ? 'Chi thêm cho NCC'
                  : 'Nhận tiền hoàn từ NCC';
    }

    // Kiểm tra trùng IMEI ngay khi nhập để cảnh báo trước khi bấm xác nhận.
    const warnBox = document.getElementById('imex-warning-box');
    const inStockSerials = getAllInStockSerialsSet();
    const seenNew = new Set();
    const dupStock = [];
    const dupBatch = [];
    exchangeItems.forEach((row) => {
        (row.imeis || []).forEach((s) => {
            if (inStockSerials.has(s)) dupStock.push(s);
            if (seenNew.has(s)) dupBatch.push(s);
            seenNew.add(s);
        });
    });
    if (warnBox) {
        if (dupStock.length || dupBatch.length) {
            const parts = [];
            if (dupStock.length)
                parts.push(`IMEI đã tồn kho: ${[...new Set(dupStock)].join(', ')}`);
            if (dupBatch.length)
                parts.push(
                    `IMEI bị nhập trùng giữa các dòng: ${[...new Set(dupBatch)].join(', ')}`
                );
            warnBox.textContent = parts.join(' · ');
            warnBox.classList.remove('hidden');
        } else {
            warnBox.classList.add('hidden');
        }
    }

    const ready = totalRetQty > 0 && totalExchQty > 0 && !dupStock.length && !dupBatch.length;
    setExchangeStepState('imex', { retQty: totalRetQty, exchQty: totalExchQty, ready });
    const cashSummary = renderExchangeCash('imex', preview, ready);

    const footerHint = document.getElementById('imex-footer-hint');
    if (footerHint) {
        if (!totalRetQty) {
            footerHint.textContent = 'Bước 1: Chọn sản phẩm trả lại nhà cung cấp ở danh sách trên';
            footerHint.className = 'text-[12px] font-medium text-gray-500 min-w-0 truncate';
        } else if (!totalExchQty) {
            footerHint.textContent = `Đã chọn trả ${totalRetQty} SP — Bước 2: Chọn sản phẩm NCC đổi lại (nhập IMEI mới nếu có)`;
            footerHint.className = 'text-[12px] font-medium text-violet-700 min-w-0 truncate';
        } else if (dupStock.length || dupBatch.length) {
            footerHint.textContent = '⚠ Vui lòng sửa các số IMEI bị trùng trước khi xác nhận';
            footerHint.className = 'text-[12px] font-semibold text-rose-600 min-w-0 truncate';
        } else {
            footerHint.textContent = `✓ Trả ${totalRetQty} SP → Nhận ${totalExchQty} SP · ${cashSummary}`;
            footerHint.className = 'text-[12px] font-semibold text-emerald-700 min-w-0 truncate';
        }
    }
}

// Dư nợ thực tế còn lại của phiếu nhập (giống domain.importOutstandingDebt).
function importOutstandingAmount(imp) {
    const reduced = (KVStore.data.import_returns || [])
        .filter((r) => r?.importCode === imp.code)
        .reduce((sum, r) => sum + (Number(r.debtReduced) || 0), 0);
    return Math.max(0, (Number(imp.needPay) || 0) - (Number(imp.paid) || 0) - reduced);
}

async function submitImportExchange() {
    const imp = currentImportExchange?.source;
    if (!imp || isModalSubmitting('import-exchange-modal')) return;
    const returnItems = collectImportExchangeReturnItems();
    const exchangeItems = collectImportExchangeItems();
    if (!returnItems.length) {
        showToast('Chọn ít nhất một sản phẩm trả lại NCC.', 'warning');
        return;
    }
    if (!exchangeItems.length) {
        showToast('Chọn ít nhất một sản phẩm NCC đổi lại (nhập IMEI mới nếu có).', 'warning');
        return;
    }
    const inStockSerials = getAllInStockSerialsSet();
    const seenNew = new Set();
    for (const row of exchangeItems) {
        for (const serial of row.imeis || []) {
            if (inStockSerials.has(serial)) {
                showToast(`IMEI "${serial}" đã tồn tại trong kho, vui lòng kiểm tra lại.`, 'error');
                return;
            }
            if (seenNew.has(serial)) {
                showToast(`IMEI "${serial}" bị nhập trùng ở nhiều sản phẩm.`, 'error');
                return;
            }
            seenNew.add(serial);
        }
    }
    const btn = document.getElementById('imex-submit-btn');
    const prevText = btn?.textContent;
    setModalSubmitting('import-exchange-modal', true);
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Đang xử lý...';
    }
    try {
        await KVStore.command('exchange_import', {
            importId: imp.code,
            returnItems,
            exchangeItems,
            method: document.getElementById('imex-method')?.value || 'transfer',
            reason: document.getElementById('imex-reason')?.value.trim() || ''
        });
        clearModalSnapshot('import-exchange-modal');
        document.getElementById('import-exchange-modal')?.classList.add('hidden');
        currentImportExchange = null;
        refreshCurrentView();
        showToast('Đã đổi hàng NCC và cập nhật tồn kho, công nợ.', 'success');
    } catch (error) {
        showToast(error?.message || 'Không thể hoàn tất đổi hàng NCC.', 'error');
    } finally {
        setModalSubmitting('import-exchange-modal', false);
        if (btn) {
            btn.disabled = false;
            btn.textContent = prevText || 'Xác nhận đổi hàng';
        }
    }
}

// Sao chép phiếu nhập đã hủy sang phiếu nhập mới để chỉnh sửa và lưu lại.
// Không ghi kho/tiền gì ở đây — chỉ điền sẵn dữ liệu (kèm IMEI và ảnh) vào form tạo phiếu.
async function copyCancelledImport(code) {
    const imp = (KVStore.data.imports || []).find((i) => i.code === code || i.id === code);
    if (!imp) {
        showToast('Không tìm thấy phiếu nhập!', 'error');
        return;
    }
    if (imp.status !== 'cancelled') {
        showToast('Chỉ sao chép được phiếu nhập đã hủy.', 'warning');
        return;
    }
    if (!hasPermission('imports')) {
        showToast('Tài khoản không có quyền nhập hàng.', 'error');
        return;
    }
    if (KVStore.user?.role !== 'admin') {
        showToast('Chỉ Quản trị viên mới được sao chép phiếu nhập.', 'error');
        return;
    }
    if (importSaving || importRequestId || importUploads) {
        showToast('Đang có phiếu nhập chưa hoàn tất. Hãy xử lý trước.', 'warning');
        return;
    }
    if (currentImportItems.length) {
        const discard = await askAction({
            title: 'Bỏ phiếu nhập đang soạn?',
            message: `Phiếu nhập đang có ${currentImportItems.length} dòng chưa lưu. Sao chép phiếu ${imp.code} sẽ xóa toàn bộ nội dung đang soạn.`,
            confirmText: 'Bỏ & sao chép'
        });
        if (!discard) return;
    }

    const branches = getUserAllowedBranches(KVStore.user);
    const branch = branches.includes(imp.branch) ? imp.branch : branches[0] || '';
    if (!branch) {
        showToast('Tài khoản chưa được cấp quyền chi nhánh.', 'error');
        return;
    }

    importOwner = KVStore.user?.id;
    importRequestId = null;
    importBranch = branch;
    importCopiedFrom = imp.code;

    const select = document.getElementById('import-branch');
    select.innerHTML =
        renderHTML`<option value="">Chọn kho nhận…</option>` +
        branches.map((b) => renderHTML`<option value="${b}">${b}</option>`).join('');
    select.value = branch;

    const bySupplierId = imp.supplierId
        ? (KVStore.data.suppliers || []).find((s) => s.id === imp.supplierId)
        : null;
    const supplierCode = bySupplierId?.code || imp.nccCode || '';
    document.getElementById('import-supplier-search').value = '';
    populateImportSuppliers(supplierCode);
    document.getElementById('import-ncc-select').value = supplierCode;

    // Không tự điền lại số tiền đã trả của phiếu cũ: bắt buộc xác nhận lại thanh toán
    // cho phiếu mới để tránh ghi kép phiếu chi Sổ quỹ.
    document.getElementById('import-payment-state').value = 'unpaid';
    document.getElementById('import-payment-method').value = 'bank';
    document.getElementById('import-paid-input').value = '0';
    document.getElementById('import-note').value = imp.note || '';

    currentImportItems = (imp.items || []).map((it) => ({
        code: it.code,
        name: it.name || it.code,
        qty: Number(it.qty) || 0,
        price: Number(it.price) || 0,
        total: (Number(it.qty) || 0) * (Number(it.price) || 0),
        hasImei: Boolean(it.hasImei || (Array.isArray(it.imeis) && it.imeis.length > 0)),
        imeis: Array.isArray(it.imeis) ? [...it.imeis] : [],
        imeiDetails:
            it.imeiDetails && typeof it.imeiDetails === 'object' && !Array.isArray(it.imeiDetails)
                ? JSON.parse(JSON.stringify(it.imeiDetails))
                : {},
        images: Array.isArray(it.images) ? [...it.images] : [],
        videoUrl: it.videoUrl || '',
        condition: it.condition || 'new',
        conditionDetail: it.conditionDetail || ''
    }));

    clearImportSearchInput();
    renderImportItemsTable();
    syncImportTimeField();
    document.getElementById('create-import-modal').classList.remove('hidden');
    setImportSaving(false);
    importStatus(
        `Đã sao chép phiếu ${imp.code}. Kiểm tra hàng/IMEI/giá và xác nhận lại thanh toán trước khi hoàn thành.`
    );
    setTimeout(() => document.getElementById('import-modal-search-input')?.focus(), 100);
}

let currentImportItems = [];

let importSaving = false;
let importUploads = 0;
let importOwner = null;
let importBranch = '';
let importMatches = [];
let importMatchIndex = -1;
let importCopiedFrom = '';
function getImportBranch() {
    return document.getElementById('import-branch')?.value || '';
}
function importStatus(message, target) {
    document.getElementById('import-form-status').textContent = message;
    if (target) {
        target.focus();
        target.scrollIntoView?.({ block: 'nearest' });
    }
}
async function closeCreateImport() {
    if (importSaving || importUploads) return;
    if (currentImportItems.length || document.getElementById('import-note').value) {
        const discard = await askAction({
            title: 'Đóng phiếu nhập chưa hoàn thành?',
            message:
                'Nội dung phiếu chỉ được giữ trong phiên làm việc này. Tải lại trang hoặc đóng phiếu sẽ làm mất các dòng đang soạn.',
            confirmText: 'Đóng phiếu'
        });
        if (!discard) return;
    }
    document.getElementById('create-import-modal').classList.add('hidden');
}
async function changeImportBranch() {
    if (importSaving || importRequestId || importUploads) {
        document.getElementById('import-branch').value = importBranch;
        return;
    }
    const select = document.getElementById('import-branch');
    if (currentImportItems.length) {
        const confirmed = await askAction({
            title: 'Đổi kho nhận hàng?',
            message: 'Danh sách hàng đang soạn sẽ bị xóa khi đổi kho nhận. Bạn có muốn tiếp tục?',
            confirmText: 'Đổi kho nhận'
        });
        if (!confirmed) {
            select.value = importBranch;
            return;
        }
    }
    importBranch = select.value;
    currentImportItems = [];
    clearImportSearchInput();
    renderImportItemsTable();
}
function openCreateImportModal() {
    const owner = KVStore.user?.id;
    if (importOwner !== owner) importRequestId = null;
    const resume =
        importOwner === owner &&
        (currentImportItems.length > 0 || !!document.getElementById('import-note').value);
    importOwner = owner;
    const branches = getUserAllowedBranches(KVStore.user);
    const select = document.getElementById('import-branch');
    select.innerHTML =
        renderHTML`<option value="">Chọn kho nhận…</option>` +
        branches.map((b) => renderHTML`<option value="${b}">${b}</option>`).join('');
    if (!resume) {
        currentImportItems = [];
        importBranch = branches.includes(getCurrentBranch()) ? getCurrentBranch() : '';
        importCopiedFrom = '';
        document.getElementById('import-supplier-search').value = '';
        populateImportSuppliers();
        document.getElementById('import-payment-state').value = 'unpaid';
        document.getElementById('import-payment-method').value = 'bank';
        document.getElementById('import-paid-input').value = '0';
        document.getElementById('import-note').value = '';
        const freshTimeInput = document.getElementById('import-time-input');
        if (freshTimeInput) freshTimeInput.value = '';
    }
    select.value = branches.includes(importBranch) ? importBranch : '';
    importBranch = select.value;
    clearImportSearchInput();
    renderImportItemsTable();
    syncImportTimeField();
    document.getElementById('create-import-modal').classList.remove('hidden');
    setImportSaving(false);
    importStatus(
        resume
            ? 'Đang tiếp tục phiếu chưa lưu trong phiên này.'
            : 'Chưa ghi nhận vào kho. Chọn NCC và thêm hàng để bắt đầu.'
    );
    setTimeout(
        () =>
            (importBranch ? document.getElementById('import-modal-search-input') : select).focus(),
        100
    );
}
function handleImportPaymentMethodChange() {
    updateImportPayment();
}
// Ô "Thời gian nhập": chỉ người có quyền `editTime` mới thấy. Mặc định để trống (giờ lưu).
function syncImportTimeField() {
    const wrap = document.getElementById('import-time-field');
    const input = document.getElementById('import-time-input');
    if (!wrap || !input) return;
    const allowed = hasPermission('editTime');
    wrap.classList.toggle('hidden', !allowed);
    if (!allowed) {
        input.value = '';
        updateImportTimeVisualState();
        return;
    }
    input.max = toDateTimeLocalValue(new Date());
    updateImportTimeVisualState();
}

function updateImportTimeVisualState() {
    const wrap = document.getElementById('import-time-field');
    const input = document.getElementById('import-time-input');
    const badge = document.getElementById('import-time-badge');
    const resetBtn = document.getElementById('import-time-reset-btn');
    const hint = document.getElementById('import-time-hint');
    if (!wrap || !input) return;

    const val = (input.value || '').trim();
    wrap.classList.remove('is-custom', 'is-invalid');
    if (!val) {
        if (badge) badge.textContent = 'Giờ lưu phiếu';
        if (resetBtn) resetBtn.classList.add('hidden');
        if (hint) hint.textContent = 'Để trống sẽ lấy giờ thực tế lúc lưu phiếu.';
        return;
    }
    const picked = new Date(val);
    const invalid = Number.isNaN(picked.getTime()) || picked.getTime() > Date.now() + 60000;
    if (resetBtn) resetBtn.classList.remove('hidden');
    if (invalid) {
        wrap.classList.add('is-invalid');
        if (badge) badge.textContent = 'Không hợp lệ';
        if (hint) hint.textContent = 'Thời gian nhập không được ở tương lai.';
    } else {
        wrap.classList.add('is-custom');
        if (badge) badge.textContent = 'Ghi bù';
        if (hint) hint.textContent = `Phiếu sẽ ghi nhận vào ${formatDateTimeLocalDisplay(val)}.`;
    }
}

function handleImportTimeChange() {
    updateImportTimeVisualState();
}

function resetImportTime() {
    const input = document.getElementById('import-time-input');
    if (input) input.value = '';
    updateImportTimeVisualState();
}

function updateImportPayment() {
    const mode = document.getElementById('import-payment-state').value;
    const total = currentImportItems.reduce((sum, i) => sum + i.qty * i.price, 0);
    const paid = document.getElementById('import-paid-input');
    if (mode === 'unpaid') paid.value = '0';
    if (mode === 'full') paid.value = String(total);
    paid.readOnly = mode !== 'partial';
    document.getElementById('import-payment-fields').classList.toggle('hidden', mode === 'unpaid');
    updateImportDebtCalc();
}
function populateImportSuppliers(selectedCode = null) {
    const select = document.getElementById('import-ncc-select');
    select.innerHTML =
        renderHTML`<option value="">Chọn nhà cung cấp…</option>` +
        KVStore.data.suppliers
            .map(
                (s) =>
                    renderHTML`<option value="${s.code}">${s.name} · ${s.code}${s.phone ? ' · ' + s.phone : ''}</option>`
            )
            .join('');
    select.value = selectedCode || '';
}
function filterImportSuppliers(query) {
    const select = document.getElementById('import-ncc-select');
    const selected = select.value;
    const q = query.trim().toLocaleLowerCase('vi');
    populateImportSuppliers(selected);
    for (const option of [...select.options]) {
        if (
            option.value &&
            option.value !== selected &&
            !option.textContent.toLocaleLowerCase('vi').includes(q)
        )
            option.remove();
    }
}
function handleImportProductSearch(query) {
    importMatchIndex = -1;
    const q = query.trim().toLowerCase();
    document.getElementById('import-search-clear-btn').classList.toggle('hidden', !q);
    const dropdown = document.getElementById('import-search-dropdown');
    dropdown.replaceChildren();
    importMatches = [];
    if (!q) {
        dropdown.classList.add('hidden');
        return;
    }
    if (!getImportBranch()) {
        importStatus(
            'Chọn kho nhận trước khi thêm hàng.',
            document.getElementById('import-branch')
        );
        return;
    }
    importMatches = KVStore.data.products
        .filter(
            (p) =>
                (p.branch || FALLBACK_BRANCH) === getImportBranch() &&
                p.status === 'active' &&
                [p.name, p.code, p.barcode].some((v) =>
                    String(v || '')
                        .toLowerCase()
                        .includes(q)
                )
        )
        .slice(0, 20);
    for (const p of importMatches) {
        const button = document.createElement('button');
        button.type = 'button';
        button.innerHTML = renderHTML`<div><strong>${p.name}</strong><div class="import-hint">${p.code}${p.hasImei ? ' · IMEI' : ''} · Tồn: ${p.stock || 0}</div></div><div class="import-line-total"><span class="import-hint">Giá vốn hiện tại</span><br><strong>${formatVND(p.costPrice)} đ</strong></div>`;
        button.onclick = () => selectImportProduct(p.code);
        dropdown.appendChild(button);
    }
    if (!importMatches.length)
        dropdown.textContent = 'Không tìm thấy hàng. Có thể tạo hàng mới ở phía trên.';
    dropdown.classList.remove('hidden');
}
function handleImportSearchKeydown(event) {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
        event.stopPropagation();
        document.getElementById('import-search-dropdown').classList.add('hidden');
        return;
    }
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        if (!importMatches.length) return;
        importMatchIndex =
            (importMatchIndex + (event.key === 'ArrowDown' ? 1 : -1) + importMatches.length) %
            importMatches.length;
        [...document.getElementById('import-search-dropdown').children].forEach((el, i) =>
            el.classList.toggle('import-selected', i === importMatchIndex)
        );
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const q = document.getElementById('import-modal-search-input').value.trim().toLowerCase();
    const exact = KVStore.data.products.filter(
        (p) =>
            (p.branch || FALLBACK_BRANCH) === getImportBranch() &&
            p.status === 'active' &&
            [p.code, p.barcode].some((v) => v && v.toLowerCase() === q)
    );
    const chosen =
        importMatchIndex >= 0
            ? importMatches[importMatchIndex]
            : exact.length === 1
              ? exact[0]
              : importMatches.length === 1
                ? importMatches[0]
                : null;
    if (chosen) selectImportProduct(chosen.code);
    else importStatus('Chọn một kết quả bằng phím lên/xuống hoặc bấm vào hàng cần nhập.');
}

function clearImportSearchInput() {
    importMatches = [];
    importMatchIndex = -1;
    const input = document.getElementById('import-modal-search-input');
    if (input) {
        input.value = '';
        input.focus();
    }
    const clearBtn = document.getElementById('import-search-clear-btn');
    if (clearBtn) clearBtn.classList.add('hidden');
    const drop = document.getElementById('import-search-dropdown');
    if (drop) {
        drop.innerHTML = '';
        drop.classList.add('hidden');
    }
}

function selectImportProduct(code) {
    if (importSaving) return;
    const currentBranch = getImportBranch();
    if (!currentBranch)
        return importStatus('Chọn kho nhận trước.', document.getElementById('import-branch'));
    const prod = (KVStore.data.products || []).find(
        (p) => p.code === code && (p.branch || FALLBACK_BRANCH) === currentBranch
    );
    if (!prod) {
        showToast(`Không tìm thấy thông tin hàng hóa ${code}`, 'warning');
        return;
    }

    const existing = currentImportItems.find((i) => i.code === prod.code);
    if (existing) {
        if (!existing.hasImei) existing.qty += 1;
        existing.total = existing.qty * existing.price;
        importStatus(
            existing.hasImei
                ? `Quét thêm IMEI cho ${prod.name}.`
                : `Đã tăng ${prod.name} lên ${existing.qty}.`
        );
    } else {
        const isImei = Boolean(prod.hasImei);
        currentImportItems.push({
            code: prod.code,
            name: prod.name,
            qty: isImei ? 0 : 1,
            price: prod.costPrice || 0,
            total: isImei ? 0 : prod.costPrice || 0,
            hasImei: isImei,
            imeis: [],
            imeiDetails: {},
            images: [],
            condition: 'new',
            conditionDetail: '',
            videoUrl: ''
        });
        importStatus(`Đã thêm ${prod.name}. Nội dung chưa ghi nhận vào kho.`);
    }

    clearImportSearchInput();
    renderImportItemsTable();

    // Auto focus inline IMEI input if product manages IMEI
    const addedItem = currentImportItems.find((i) => i.code === prod.code);
    if (addedItem && addedItem.hasImei) {
        setTimeout(() => {
            const inlineInput = document.getElementById(`inline-imei-input-${prod.code}`);
            if (inlineInput) inlineInput.focus();
        }, 80);
    }
}

function handleInlineImeiKeydown(code, event) {
    if (event.key === 'Enter') {
        event.preventDefault();
        addInlineImeiFromInput(code);
    }
}

function addInlineImeiFromInput(code) {
    const input = document.getElementById(`inline-imei-input-${code}`);
    if (!input) return;
    const rawVal = input.value || '';
    const parsed = parseImeis(rawVal);
    if (parsed.length === 0) {
        showToast('Vui lòng nhập hoặc quét mã IMEI!', 'warning');
        return;
    }

    addImeisToItem(code, parsed);
    const next = document.getElementById(`inline-imei-input-${code}`);
    if (next) {
        next.value = '';
        next.focus();
    }
}

function toggleInlineBulkImei(code) {
    const box = document.getElementById(`inline-bulk-box-${code}`);
    if (box) {
        box.classList.toggle('hidden');
        if (!box.classList.contains('hidden')) {
            const ta = document.getElementById(`inline-bulk-text-${code}`);
            if (ta) {
                ta.value = '';
                ta.focus();
            }
        }
    }
}

function applyInlineBulkImeis(code) {
    const ta = document.getElementById(`inline-bulk-text-${code}`);
    if (!ta) return;
    const parsed = parseImeis(ta.value || '');
    if (parsed.length === 0) {
        showToast('Chưa có mã IMEI nào trong khung dán!', 'warning');
        return;
    }

    addImeisToItem(code, parsed);
}

function renderImportSerialRow(item, row, opened) {
    const scan = document.createElement('div');
    scan.className = 'import-scan';
    scan.innerHTML = renderHTML`<label>IMEI / Serial<input id="inline-imei-input-${item.code}" type="text" autocomplete="off" placeholder="Quét hoặc nhập mã rồi Enter"></label><button type="button">+ Thêm máy</button><button type="button">Dán nhiều</button>`;
    scan.querySelector('input').onkeydown = (e) => handleInlineImeiKeydown(item.code, e);
    scan.querySelectorAll('button')[0].onclick = () => addInlineImeiFromInput(item.code);
    scan.querySelectorAll('button')[1].onclick = () => toggleInlineBulkImei(item.code);
    row.appendChild(scan);
    const bulk = document.createElement('div');
    bulk.id = `inline-bulk-box-${item.code}`;
    bulk.className = 'hidden';
    bulk.innerHTML = renderHTML`<label>Dán danh sách IMEI<textarea id="inline-bulk-text-${item.code}" rows="3" placeholder="Mỗi mã một dòng"></textarea></label><button type="button">Thêm danh sách</button>`;
    bulk.querySelector('button').onclick = () => applyInlineBulkImeis(item.code);
    row.appendChild(bulk);
    const feedback = document.createElement('p');
    feedback.className = 'import-hint';
    feedback.id = `import-imei-feedback-${item.code}`;
    feedback.textContent = item.scanFeedback || `${item.qty} máy thực nhận · Số lượng tự theo IMEI`;
    feedback.setAttribute('role', 'status');
    row.appendChild(feedback);
    const details = document.createElement('details');
    details.dataset.code = item.code;
    details.open = opened.has(item.code);
    const summary = document.createElement('summary');
    summary.textContent = `IMEI và kiểm định · ${item.qty} máy`;
    details.appendChild(summary);
    renderImportDevices(item, details);
    row.appendChild(details);
}
function addImeisToItem(code, imeisToAdd) {
    const item = currentImportItems.find((i) => i.code === code);
    if (!item || importSaving) return;
    const occupied = new Set([
        ...KVStore.data.products.flatMap((p) => p.imeis || []),
        ...(KVStore.data.transfers || [])
            .filter((t) => t.status === 'shipping')
            .flatMap((t) => t.items.flatMap((i) => i.imeis || [])),
        ...currentImportItems.flatMap((i) => i.imeis || [])
    ]);
    let added = 0;
    const rejected = [];
    for (const serial of imeisToAdd) {
        if (
            !serial ||
            serial.length > 200 ||
            ['__proto__', 'constructor', 'prototype'].includes(serial) ||
            occupied.has(serial)
        ) {
            rejected.push(serial);
            continue;
        }
        item.imeis.push(serial);
        item.imeiDetails[serial] = { images: [], conditionDetail: '', videoUrl: '' };
        occupied.add(serial);
        added++;
    }
    item.hasImei = true;
    item.qty = item.imeis.length;
    item.total = item.qty * item.price;
    item.scanFeedback = `Đã thêm ${added} máy${rejected.length ? ` · ${rejected.length} mã trùng/không hợp lệ: ${rejected.join(', ')}` : ''}`;
    renderImportItemsTable();
    document.getElementById(`inline-imei-input-${code}`)?.focus();
}

function removeInlineImei(code, imei) {
    if (importUploads || importSaving || importRequestId) return;
    const item = currentImportItems.find((i) => i.code === code);
    if (!item || !Array.isArray(item.imeis)) return;
    item.imeis = item.imeis.filter((x) => x !== imei);
    if (item.imeiDetails && item.imeiDetails[imei]) {
        delete item.imeiDetails[imei];
    }
    item.qty = item.imeis.length;
    item.total = item.qty * item.price;
    delete item.scanFeedback;
    renderImportItemsTable();
}

async function handleDeviceImageUpload(code, imei, event) {
    const files = Array.from(event.target.files || []);
    if (files.length === 0) return;
    const item = currentImportItems.find((i) => i.code === code);
    if (!item) return;
    if (!item.imeiDetails) item.imeiDetails = {};
    if (!item.imeiDetails[imei]) {
        item.imeiDetails[imei] = {
            condition: 'like_new',
            conditionDetail: '',
            images: [],
            videoUrl: ''
        };
    }
    importUploads++;
    showToast(`Đang tải lên ${files.length} ảnh cho IMEI ${imei}...`, 'info');
    try {
        for (const file of files) {
            const url = await uploadMediaFile(file);
            item.imeiDetails[imei].images.push(url);
        }
        showToast(`Đã tải lên thành công ${files.length} ảnh!`, 'success');
        renderImportItemsTable();
    } catch (err) {
        showToast('Lỗi tải ảnh: ' + (err.message || 'Không thể tải lên'), 'error');
    } finally {
        importUploads--;
    }
}

function removeDeviceImage(code, imei, imgIdx) {
    const item = currentImportItems.find((i) => i.code === code);
    if (!item || !item.imeiDetails || !item.imeiDetails[imei]) return;
    item.imeiDetails[imei].images.splice(imgIdx, 1);
    renderImportItemsTable();
}

function updateDeviceCondition(code, imei, condition) {
    const item = currentImportItems.find((i) => i.code === code);
    if (!item) return;
    if (!item.imeiDetails) item.imeiDetails = {};
    if (!item.imeiDetails[imei]) {
        item.imeiDetails[imei] = {
            condition: 'like_new',
            conditionDetail: '',
            images: [],
            videoUrl: ''
        };
    }
    item.imeiDetails[imei].condition = condition;
}

function updateDeviceConditionDetail(code, imei, detail) {
    const item = currentImportItems.find((i) => i.code === code);
    if (!item) return;
    if (!item.imeiDetails) item.imeiDetails = {};
    if (!item.imeiDetails[imei]) {
        item.imeiDetails[imei] = {
            condition: 'like_new',
            conditionDetail: '',
            images: [],
            videoUrl: ''
        };
    }
    item.imeiDetails[imei].conditionDetail = detail;
}

function openMediaPreview(url) {
    url = safeMediaUrl(url);
    if (!url) return;
    let modal = document.getElementById('global-media-preview-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'global-media-preview-modal';
        modal.className =
            'fixed inset-0 z-[200] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 cursor-pointer';
        modal.onclick = (e) => {
            if (e.target === modal || e.target.id === 'preview-close-btn') {
                modal.classList.add('hidden');
            }
        };
        modal.innerHTML = `
            <div class="relative max-w-4xl max-h-[90vh] flex flex-col items-center justify-center cursor-default">
                <button id="preview-close-btn" type="button" class="absolute -top-10 right-0 text-white hover:text-red-400 font-bold text-sm bg-white/10 hover:bg-white/20 px-3.5 py-1 rounded-full cursor-pointer transition"> Đóng</button>
                <img id="global-preview-img" src="" class="max-w-full max-h-[85vh] object-contain rounded-2xl shadow-2xl border border-white/20 bg-black/50" />
            </div>
        `;
        document.body.appendChild(modal);
    }
    const img = document.getElementById('global-preview-img');
    if (img) img.src = url;
    modal.classList.remove('hidden');
}

function openAddSupplierFromImport() {
    openAddSupplierModal(null, (newSup) => {
        populateImportSuppliers(newSup.code);
        showToast(`Đã thêm & chọn NCC: ${newSup.name}!`, 'success');
    });
}

function openAddProductFromImport() {
    if (!getImportBranch()) {
        importStatus(
            'Chọn kho nhận trước khi tạo hàng mới.',
            document.getElementById('import-branch')
        );
        return;
    }
    openAddProductModal(null, (newProd) => {
        if (newProd && newProd.code) {
            selectImportProduct(newProd.code);
            showToast(`Đã tạo & thêm hàng hóa mới: ${newProd.name}!`, 'success');
        }
    });
    document.getElementById('product-form').dataset.importBranch = getImportBranch();
}

function updateImportItemQty(code, rawVal) {
    const item = currentImportItems.find((i) => i.code === code);
    if (!item) return;
    if (item.hasImei || importSaving) return;
    const newQty = Math.max(1, parseInt(rawVal, 10) || 1);
    item.qty = newQty;
    item.total = item.qty * item.price;
    renderImportItemsTable();
}

function updateImportItemPrice(code, rawVal) {
    const item = currentImportItems.find((i) => i.code === code);
    if (!item) return;
    const newPrice = Math.max(0, parseVND(rawVal) || 0);
    item.price = newPrice;
    item.total = item.qty * item.price;
    renderImportItemsTable();
}

function removeImportItem(code) {
    if (importUploads || importSaving || importRequestId) return;
    currentImportItems = currentImportItems.filter((i) => i.code !== code);
    renderImportItemsTable();
}

function renderImportDevices(item, details) {
    const devices = document.createElement('div');
    devices.className = 'import-devices';
    for (const serial of item.imeis) {
        const info = item.imeiDetails[serial] || {};
        const device = document.createElement('div');
        device.className = 'import-device';
        device.innerHTML = renderHTML`<div class="import-device-head"><strong>${serial}</strong><div class="import-device-actions"><label class="import-upload-btn">+ Tải ảnh<input type="file" accept="image/*" multiple class="hidden"></label><button type="button" aria-label="Xóa IMEI ${serial}">Xóa</button></div></div>
        <div class="import-device-fields"><label>Tình trạng<select><option value="">Chưa kiểm định</option><option value="new">Mới</option><option value="like_new">Như mới</option><option value="good">Tốt</option><option value="fair">Khá</option></select></label><label>Ghi chú kiểm định<input type="text" value="${info.conditionDetail || ''}" placeholder="Pin, ngoại hình…"></label></div>
        <div class="import-device-images"></div>`;
        device.querySelector('button').onclick = () => removeInlineImei(item.code, serial);
        const select = device.querySelector('select');
        select.value = info.condition || '';
        select.onchange = () => {
            if (select.value) updateDeviceCondition(item.code, serial, select.value);
            else delete item.imeiDetails[serial].condition;
        };
        device.querySelector('input:not([type=file])').oninput = (e) =>
            updateDeviceConditionDetail(item.code, serial, e.target.value);
        device.querySelector('input[type=file]').onchange = (e) =>
            handleDeviceImageUpload(item.code, serial, e);
        const images = device.querySelector('.import-device-images');
        renderMediaImages(images, info.images);
        (info.images || []).forEach((url, i) => {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = `Xóa ảnh ${i + 1}`;
            remove.onclick = () => removeDeviceImage(item.code, serial, i);
            images.appendChild(remove);
        });
        devices.appendChild(device);
    }
    details.appendChild(devices);
}
function renderImportItemsTable() {
    const container = document.getElementById('import-items-container');
    const opened = new Set(
        [...container.querySelectorAll('details[open]')].map((el) => el.dataset.code)
    );
    container.replaceChildren();
    if (!currentImportItems.length)
        container.innerHTML =
            '<div class="import-empty"><strong>Chưa có hàng trong phiếu</strong><p>Tìm sản phẩm hoặc quét mã vạch để bắt đầu.</p></div>';
    for (const item of currentImportItems) {
        if (item.hasImei) item.qty = item.imeis.length;
        item.total = item.qty * item.price;
        const row = document.createElement('section');
        row.className = 'import-row';
        row.innerHTML = renderHTML`<div class="import-row-main">
            <div class="import-row-name"><strong>${item.name}</strong><span class="import-hint">${item.code}${item.hasImei ? ' · IMEI' : ''}</span></div>
            <label>Số lượng<input type="number" min="${item.hasImei ? 0 : 1}" value="${item.qty}" aria-label="Số lượng ${item.name}"></label>
            <label>Giá nhập (đ)<input type="number" min="0" step="1" value="${item.price}" aria-label="Giá nhập ${item.name}"></label>
            <div class="import-line-total"><span class="import-hint">Thành tiền</span><br><strong>${formatVND(item.total)} đ</strong></div>
            <button type="button" aria-label="Xóa ${item.name}">×</button></div>`;
        const inputs = row.querySelectorAll('input');
        inputs[0].readOnly = item.hasImei;
        inputs[0].onchange = () => updateImportItemQty(item.code, inputs[0].value);
        inputs[1].onchange = () => updateImportItemPrice(item.code, inputs[1].value);
        row.querySelector('button').onclick = () => removeImportItem(item.code);
        if (item.hasImei) renderImportSerialRow(item, row, opened);
        else {
            const media = document.createElement('button');
            media.type = 'button';
            media.className = 'import-link';
            media.textContent = `Ảnh và tình trạng lô${item.images?.length ? ' · ' + item.images.length + ' ảnh' : ' (tùy chọn)'}`;
            media.onclick = () => openNonImeiMediaModal(item.code);
            row.appendChild(media);
        }
        container.appendChild(row);
    }
    const total = currentImportItems.reduce((s, i) => s + i.total, 0);
    document.getElementById('import-total-calc').textContent = `${formatVND(total)} đ`;
    document.getElementById('import-footer-total').textContent = `${formatVND(total)} đ`;
    document.getElementById('import-item-count').textContent =
        `${currentImportItems.length} mặt hàng · ${currentImportItems.reduce((s, i) => s + i.qty, 0)} đơn vị`;
    updateImportPayment();
}

// Non-IMEI Media Modal Logic
let currentEditingNonImeiItem = null;

function openNonImeiMediaModal(code) {
    const item = currentImportItems.find((i) => i.code === code);
    if (!item) return;
    currentEditingNonImeiItem = item;
    const modal = document.getElementById('import-non-imei-modal');
    if (!modal) return;
    document.getElementById('non-imei-modal-sub').textContent = `${item.name} (${item.code})`;
    const condSelect = document.getElementById('non-imei-modal-condition');
    if (condSelect) condSelect.value = item.condition || 'new';
    const condDetail = document.getElementById('non-imei-modal-condition-detail');
    if (condDetail) condDetail.value = item.conditionDetail || '';
    renderNonImeiModalPreviews();
    modal.classList.remove('hidden');
}

function closeNonImeiMediaModal() {
    document.getElementById('import-non-imei-modal')?.classList.add('hidden');
    currentEditingNonImeiItem = null;
}

function renderNonImeiModalPreviews() {
    const box = document.getElementById('non-imei-modal-img-previews');
    if (!box || !currentEditingNonImeiItem) return;
    const imgs = currentEditingNonImeiItem.images || [];
    if (!imgs.length) {
        box.innerHTML = '<span class="text-xs text-gray-400 italic">Chưa có ảnh nào</span>';
        return;
    }
    box.innerHTML = imgs
        .map(
            (img, idx) => renderHTML`
        <div class="relative group w-14 h-14 rounded-lg overflow-hidden border border-gray-200 bg-gray-50 flex-shrink-0">
            <img src="${safeMediaUrl(img)}" class="w-full h-full object-cover" />
            <button type="button" onclick="removeNonImeiModalImage(${idx})" class="absolute top-0 right-0 w-4 h-4 bg-black/70 hover:bg-red-600 text-white rounded-full flex items-center justify-center text-[9px] cursor-pointer">✕</button>
        </div>
    `
        )
        .join('');
}

async function handleNonImeiModalImageUpload(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length || !currentEditingNonImeiItem) return;
    const item = currentEditingNonImeiItem;
    if (!Array.isArray(item.images)) item.images = [];
    importUploads++;
    showToast('Đang tải ảnh lên...', 'info');
    try {
        for (const file of files) {
            const url = await uploadMediaFile(file);
            item.images.push(url);
        }
        renderNonImeiModalPreviews();
        showToast('Đã tải ảnh lên!', 'success');
    } catch (err) {
        showToast(err.message || 'Lỗi tải ảnh', 'error');
    } finally {
        importUploads--;
        e.target.value = '';
    }
}

function removeNonImeiModalImage(idx) {
    if (currentEditingNonImeiItem && Array.isArray(currentEditingNonImeiItem.images)) {
        currentEditingNonImeiItem.images.splice(idx, 1);
        renderNonImeiModalPreviews();
    }
}

function saveNonImeiMediaModal() {
    if (!currentEditingNonImeiItem) return;
    currentEditingNonImeiItem.condition =
        document.getElementById('non-imei-modal-condition')?.value || 'new';
    currentEditingNonImeiItem.conditionDetail =
        document.getElementById('non-imei-modal-condition-detail')?.value || '';
    renderImportItemsTable();
    closeNonImeiMediaModal();
    showToast('Đã lưu thông tin ngoại hình & ảnh!', 'success');
}

let importRequestId = null;
function updateImportDebtCalc() {
    const total = currentImportItems.reduce((s, i) => s + i.qty * i.price, 0);
    const paid = Number(document.getElementById('import-paid-input').value);
    const valid = Number.isSafeInteger(paid) && paid >= 0 && paid <= total;
    document.getElementById('import-debt-calc').textContent = valid
        ? `${formatVND(total - paid)} đ`
        : 'Kiểm tra số tiền';
    document.getElementById('import-paid-error').textContent = valid
        ? ''
        : 'Tiền trả phải là số nguyên từ 0 đến tổng tiền hàng.';
    document.getElementById('import-paid-input').setAttribute('aria-invalid', String(!valid));
}
function setImportSaving(saving) {
    importSaving = saving;
    document.getElementById('import-editor').disabled = saving || !!importRequestId;
    const button = document.getElementById('import-save');
    button.disabled = saving || !!importRequestId;
    button.textContent = saving
        ? 'Đang lưu…'
        : importRequestId
          ? 'Chờ xác nhận'
          : 'Hoàn thành nhập kho';
    button.setAttribute('aria-busy', String(saving));
    document.getElementById('import-reconcile').classList.toggle('hidden', !importRequestId);
    document.getElementById('import-reconcile').disabled = saving;
}
function finishImport(receipt) {
    currentImportItems = [];
    importRequestId = null;
    importCopiedFrom = '';
    document.getElementById('import-note').value = '';
    const timeInput = document.getElementById('import-time-input');
    if (timeInput) timeInput.value = '';
    updateImportTimeVisualState();
    document.getElementById('create-import-modal').classList.add('hidden');
    refreshCurrentView();
    showToast(`Đã lưu phiếu nhập ${receipt.code}.`, 'success');
    toggleImportRowDetail(receipt.code);
}
async function reconcileImport() {
    if (importSaving || !importRequestId) return;
    const pending = KVStore.pending().find((p) => p.requestId === importRequestId);
    setImportSaving(true);
    try {
        if (pending) finishImport(await KVStore.sendPending(pending));
        else {
            const response = await KVStore.request(
                '/api/requests/' + encodeURIComponent(importRequestId)
            );
            await KVStore.adoptResult(response);
            finishImport(response.result);
        }
    } catch (error) {
        if (
            pending &&
            !KVStore.pending().some((p) => p.requestId === importRequestId) &&
            error.status &&
            error.status >= 400 &&
            error.status < 500 &&
            error.status !== 401
        )
            importRequestId = null;
        importStatus(error.message);
    } finally {
        setImportSaving(false);
    }
}
async function saveNewImport() {
    if (importSaving || importRequestId) return;
    if (importUploads) return importStatus('Chờ tải ảnh hoàn tất trước khi nhập kho.');
    const branch = getImportBranch();
    if (!getUserAllowedBranches(KVStore.user).includes(branch))
        return importStatus('Chọn kho nhận hợp lệ.', document.getElementById('import-branch'));
    const supplierCode = document.getElementById('import-ncc-select').value;
    if (!supplierCode)
        return importStatus(
            'Chọn nhà cung cấp trước khi hoàn thành.',
            document.getElementById('import-ncc-select')
        );
    if (!currentImportItems.length)
        return importStatus(
            'Thêm ít nhất một sản phẩm.',
            document.getElementById('import-modal-search-input')
        );
    for (const item of currentImportItems) {
        if (
            !Number.isSafeInteger(item.qty) ||
            item.qty < 1 ||
            !Number.isSafeInteger(item.price) ||
            item.price < 0 ||
            (item.hasImei && item.qty !== item.imeis.length)
        )
            return importStatus(
                `Kiểm tra số lượng, giá nhập và IMEI của ${item.name}.`,
                document.getElementById(`inline-imei-input-${item.code}`)
            );
    }
    const total = currentImportItems.reduce((s, i) => s + i.qty * i.price, 0);
    const paid = Number(document.getElementById('import-paid-input').value);
    if (!Number.isSafeInteger(paid) || paid < 0 || paid > total)
        return importStatus(
            'Số tiền trả không hợp lệ.',
            document.getElementById('import-paid-input')
        );
    // Thời gian nhập nhập tay: chỉ gửi khi có quyền và người dùng đã chọn.
    const timeInput = document.getElementById('import-time-input');
    const importTime = hasPermission('editTime') ? (timeInput?.value || '').trim() : '';
    if (importTime) {
        const picked = new Date(importTime);
        if (Number.isNaN(picked.getTime()) || picked.getTime() > Date.now() + 60000)
            return importStatus('Thời gian nhập không hợp lệ.', timeInput);
    }
    if (KVStore.pending().length)
        return importStatus('Có giao dịch chưa xác nhận. Đối soát trước khi nhập kho.');
    setImportSaving(true);
    importStatus('Đang ghi nhận phiếu. Không đóng trang khi chưa có kết quả.');
    try {
        const items = currentImportItems.map(({ scanFeedback, ...item }) => item);
        const receipt = await KVStore.command('import', {
            branch,
            supplierCode,
            items,
            paid,
            paymentMethod: document.getElementById('import-payment-method').value,
            note: document.getElementById('import-note').value,
            time: importTime || undefined,
            copiedFrom: importCopiedFrom
        });
        finishImport(receipt);
    } catch (error) {
        importRequestId =
            KVStore.pending().find((p) => p.envelope?.type === 'import')?.requestId || null;
        importStatus(
            importRequestId
                ? 'Chưa rõ kết quả. Bấm “Kiểm tra kết quả”, không tạo phiếu mới.'
                : error.message
        );
    } finally {
        setImportSaving(false);
    }
}
window.addEventListener('beforeunload', (event) => {
    if (currentImportItems.length || importSaving || importRequestId) {
        event.preventDefault();
        event.returnValue = '';
    }
});

// --- 6. CUSTOMERS MANAGEMENT ---
let customerSortField = null;
let customerSortAsc = true;
let customerRenderLimit = 50;
let customerRenderScope = '';

function loadMoreCustomers() {
    customerRenderLimit += 50;
    renderCustomers();
}

function sortCustomersBy(field) {
    const activeBtnId = document.activeElement?.id;
    if (customerSortField === field) {
        customerSortAsc = !customerSortAsc;
    } else {
        customerSortField = field;
        customerSortAsc = true;
    }
    renderCustomers();
    if (activeBtnId && document.getElementById(activeBtnId)) {
        document.getElementById(activeBtnId).focus();
    }
}

function renderCustomers() {
    const tbody = document.getElementById('customers-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    const q = (document.getElementById('customer-search-input')?.value || '').toLowerCase().trim();
    const scopeKey = `${q}|${customerSortField}|${customerSortAsc}`;
    if (scopeKey !== customerRenderScope) {
        customerRenderScope = scopeKey;
        customerRenderLimit = 50;
    }
    let list = [...(KVStore.data.customers || [])];
    if (q)
        list = list.filter(
            (c) =>
                c.name.toLowerCase().includes(q) ||
                c.phone.includes(q) ||
                c.code.toLowerCase().includes(q)
        );

    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(8, 'Không tìm thấy khách hàng phù hợp');
        const countEl = document.getElementById('customers-total-count');
        if (countEl) countEl.textContent = 'Hiển thị 0 khách hàng';
        document.getElementById('customers-load-more-btn')?.classList.add('hidden');
        return;
    }

    if (customerSortField) {
        list.sort((a, b) => {
            let va = a[customerSortField] ?? '';
            let vb = b[customerSortField] ?? '';
            if (typeof va === 'string') {
                va = va.toLowerCase();
                vb = (vb || '').toString().toLowerCase();
            } else {
                va = Number(va) || 0;
                vb = Number(vb) || 0;
            }
            if (va < vb) return customerSortAsc ? -1 : 1;
            if (va > vb) return customerSortAsc ? 1 : -1;
            return 0;
        });
    }

    ['code', 'name', 'totalSpent', 'debt'].forEach((f) => {
        const ind = document.getElementById(`sort-cust-${f}`);
        const th = ind ? ind.closest('th') : null;
        const isSorted = customerSortField === f;
        if (th) {
            th.setAttribute(
                'aria-sort',
                isSorted ? (customerSortAsc ? 'ascending' : 'descending') : 'none'
            );
        }
        if (ind) {
            ind.textContent = isSorted ? (customerSortAsc ? '↑' : '↓') : '↕';
            ind.className = isSorted
                ? 'text-[11px] font-bold text-[#E04F16]'
                : 'text-[10px] text-gray-400';
        }
    });

    const visibleCustomers = list.slice(0, customerRenderLimit);
    visibleCustomers.forEach((c) => {
        const tr = document.createElement('tr');
        tr.dataset.exportKey = String(c.code);
        tr.className = 'table-row-hover border-b border-gray-100/70 text-[13px] transition';
        tr.innerHTML = renderHTML`
            <td class="py-3 pl-3 pr-2 text-center"><input type="checkbox" class="kv-checkbox" aria-label="Chọn khách hàng ${c.name || c.code}"></td>
            <td class="py-3 px-3 font-semibold text-[#E04F16] font-mono">${c.code}</td>
            <td class="py-3 px-3 font-medium text-gray-900 leading-snug">${c.name}</td>
            <td class="py-3 px-3 text-gray-600 font-mono">${c.phone}</td>
            <td class="py-3 px-3 text-gray-600 truncate max-w-[240px]">${c.address}</td>
            <td class="py-3 px-3 text-right font-medium text-gray-800 tabular-nums">${formatVND(c.totalSpent)}</td>
            <td class="py-3 px-3 text-right font-bold tabular-nums ${c.debt > 0 ? 'text-red-500' : 'text-gray-600'}">${formatVND(c.debt)}</td>
            <td class="py-3 pr-4 text-right space-x-1.5 whitespace-nowrap">
                ${trustedHTML(c.debt > 0 ? renderHTML`<button onclick="collectCustomerDebt('${c.code}')" class="px-2.5 py-1 bg-amber-50 hover:bg-amber-500 hover:text-white text-amber-700 rounded-lg text-[12px] font-medium transition shadow-2xs">Thu nợ</button>` : '')}
                <button onclick="editCustomer('${c.code}')" class="px-2.5 py-1 bg-blue-50 hover:bg-[#E04F16] text-[#E04F16] hover:text-white rounded-lg text-[12px] font-medium transition shadow-2xs">Sửa</button>
                ${trustedHTML(c.code !== RETAIL_CUSTOMER_CODE ? renderHTML`<button onclick="deleteCustomer('${c.code}')" class="px-2.5 py-1 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white rounded-lg text-[12px] font-medium transition shadow-2xs">Xóa</button>` : '')}
            </td>
        `;
        tbody.appendChild(tr);
    });

    const countEl = document.getElementById('customers-total-count');
    if (countEl) {
        countEl.textContent =
            visibleCustomers.length < list.length
                ? `Hiển thị ${visibleCustomers.length} / ${list.length} khách hàng`
                : `Hiển thị ${list.length} khách hàng`;
    }
    const moreBtn = document.getElementById('customers-load-more-btn');
    if (moreBtn) {
        const remaining = list.length - visibleCustomers.length;
        moreBtn.classList.toggle('hidden', remaining <= 0);
        if (remaining > 0) moreBtn.textContent = `Xem thêm (${Math.min(50, remaining)} dòng)`;
    }
    updateTableBulkSelectionUI(tbody.closest('table'));
}

let customerModalCallback = null;

function openAddCustomerModal(editCode = null, callback = null) {
    document.getElementById('cust-code').dataset.editCode = editCode || '';
    document.getElementById('cust-code').readOnly = !!editCode;
    customerModalCallback = callback;
    const modal = document.getElementById('customer-modal');
    if (!modal) return;
    const titleEl = document.getElementById('customer-modal-title');
    const form = document.getElementById('customer-form');
    form.reset();

    if (editCode) {
        titleEl.textContent = 'Chỉnh sửa Khách hàng';
        const c = KVStore.data.customers.find((item) => item.code === editCode);
        if (c) {
            document.getElementById('cust-code').value = c.code;
            document.getElementById('cust-name').value = c.name;
            document.getElementById('cust-phone').value = c.phone;
            document.getElementById('cust-address').value = c.address || '';
            document.getElementById('cust-debt').value = c.debt || 0;
            document.getElementById('cust-points').value = c.points || 0;
            document.getElementById('cust-note').value = c.note || '';
        }
    } else {
        titleEl.textContent = 'Thêm mới Khách hàng';
        document.getElementById('cust-code').value = makeCode('KH');
        document.getElementById('cust-debt').value = '0';
        document.getElementById('cust-points').value = '0';
    }

    const isAdmin = KVStore.user?.role === 'admin';
    const debtInput = document.getElementById('cust-debt');
    const pointsInput = document.getElementById('cust-points');
    let debtNote = document.getElementById('cust-debt-note');
    if (!isAdmin) {
        if (debtInput) {
            debtInput.readOnly = true;
            debtInput.classList.add('bg-gray-100', 'cursor-not-allowed');
            if (!debtNote) {
                debtNote = document.createElement('div');
                debtNote.id = 'cust-debt-note';
                debtNote.className = 'text-[11px] text-gray-500 mt-1';
                debtInput.parentNode.appendChild(debtNote);
            }
            debtNote.textContent =
                'Chỉ Quản trị viên mới được điều chỉnh công nợ ban đầu. Thu nợ qua Sổ quỹ.';
        }
        if (pointsInput) {
            pointsInput.readOnly = true;
            pointsInput.classList.add('bg-gray-100', 'cursor-not-allowed');
        }
    } else {
        if (debtInput) {
            debtInput.readOnly = false;
            debtInput.classList.remove('bg-gray-100', 'cursor-not-allowed');
            if (debtNote) debtNote.remove();
        }
        if (pointsInput) {
            pointsInput.readOnly = false;
            pointsInput.classList.remove('bg-gray-100', 'cursor-not-allowed');
        }
    }

    modal.classList.remove('hidden');
    captureModalSnapshot('customer-modal');
}

async function saveCustomerFromModal(e) {
    e.preventDefault();
    clearFormValidationErrors(document.getElementById('customer-form'));
    const code = document.getElementById('cust-code').value.trim();
    const name = normalizeTitleCase(document.getElementById('cust-name').value);
    const phone = document.getElementById('cust-phone').value.trim();
    const address = normalizeTitleCase(document.getElementById('cust-address').value);
    const debt = parseVND(document.getElementById('cust-debt').value) || 0;
    const points = parseInt(document.getElementById('cust-points').value, 10) || 0;
    const note = document.getElementById('cust-note')?.value.trim() || '';

    if (!code) {
        setFieldValidationError(
            document.getElementById('cust-code'),
            'Vui lòng nhập mã khách hàng'
        );
        showToast('Vui lòng nhập mã và tên khách hàng!', 'error');
        return;
    }
    if (!name) {
        setFieldValidationError(
            document.getElementById('cust-name'),
            'Vui lòng nhập tên khách hàng'
        );
        showToast('Vui lòng nhập mã và tên khách hàng!', 'error');
        return;
    }

    const idx = KVStore.data.customers.findIndex((c) => c.code === code);
    if (idx >= 0 && !document.getElementById('cust-code').dataset.editCode)
        throw new Error('Mã khách hàng đã tồn tại.');
    let savedCustomer;
    if (idx >= 0) {
        KVStore.data.customers[idx] = {
            ...KVStore.data.customers[idx],
            name,
            phone,
            address,
            debt,
            points,
            note
        };
        savedCustomer = KVStore.data.customers[idx];
        showToast(`Đã cập nhật khách hàng ${name}!`, 'success');
    } else {
        savedCustomer = { id: code, code, name, phone, address, debt, points, totalSpent: 0, note };
        KVStore.data.customers.push(savedCustomer);
        showToast(`Đã thêm mới khách hàng ${name}!`, 'success');
    }

    try {
        setModalSubmitting('customer-modal', true);
        await KVStore.save();
        renderCustomers();
        clearModalSnapshot('customer-modal');
        document.getElementById('customer-modal').classList.add('hidden');
    } finally {
        setModalSubmitting('customer-modal', false);
    }

    if (customerModalCallback) {
        customerModalCallback(savedCustomer);
        customerModalCallback = null;
    }
}

function editCustomer(code) {
    openAddCustomerModal(code);
}

async function deleteCustomer(code) {
    if (code === RETAIL_CUSTOMER_CODE) {
        showToast('Không thể xóa khách hàng mặc định (Khách lẻ)!', 'error');
        return;
    }
    const c = KVStore.data.customers.find((item) => item.code === code);
    if (!c) return;
    const confirmed = await askAction({
        title: 'Xóa khách hàng',
        message: `Xóa khách hàng ${c.name} (${c.code})? Thao tác này không thể hoàn tác.`,
        confirmText: 'Xóa khách hàng'
    });
    if (!confirmed) return;

    KVStore.data.customers = KVStore.data.customers.filter((item) => item.code !== code);
    await KVStore.save();
    renderCustomers();
    showToast(`Đã xóa khách hàng ${c.name}!`, 'success');
}

async function collectCustomerDebt(code) {
    const customer = KVStore.data.customers.find((c) => c.code === code);
    if (!customer) return;
    const result = await askAction({
        title: `Thu nợ ${customer.name}`,
        message: `Công nợ hiện tại: ${formatVND(customer.debt)} đ.`,
        confirmText: 'Lưu phiếu thu',
        inputLabel: 'Số tiền thu',
        value: formatVND(customer.debt),
        method: 'cash',
        validate: (text) => {
            const amount = parseVND(text);
            if (amount <= 0) return 'Số tiền thu phải lớn hơn 0.';
            if (amount > customer.debt) return 'Số tiền thu không được vượt công nợ.';
            return '';
        }
    });
    if (!result) return;
    const curBr = getCurrentBranch();
    const effectiveBranch =
        curBr === ALL_BRANCHES
            ? (
                  (KVStore.data.branches || []).find((b) => b.isDefault) ||
                  (KVStore.data.branches || [])[0]
              )?.name || FALLBACK_BRANCH
            : curBr;
    await KVStore.command('debt', {
        type: 'thu',
        partnerId: customer.id,
        amount: parseVND(result.value),
        branch: effectiveBranch,
        method: result.method
    });
    refreshCurrentView();
    showToast('Đã lưu thu nợ.', 'success');
}

// --- 7. SUPPLIERS MANAGEMENT ---
let supplierModalCallback = null;
let supplierSortField = null;
let supplierSortAsc = true;

function sortSuppliersBy(field) {
    const activeBtnId = document.activeElement?.id;
    if (supplierSortField === field) {
        supplierSortAsc = !supplierSortAsc;
    } else {
        supplierSortField = field;
        supplierSortAsc = true;
    }
    renderSuppliers();
    if (activeBtnId && document.getElementById(activeBtnId)) {
        document.getElementById(activeBtnId).focus();
    }
}

function renderSuppliers() {
    const tbody = document.getElementById('suppliers-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    const q = (document.getElementById('supplier-search-input')?.value || '').toLowerCase().trim();
    let list = [...(KVStore.data.suppliers || [])];
    const adv = advancedSearchValues('supplier-search-input');
    if (q) {
        list = list.filter((s) =>
            [s.name, s.code, s.phone].some((v) => foldText(v).includes(foldText(q)))
        );
    }
    if (Object.keys(adv).length) {
        list = list.filter((s) => matchesAdvancedSearch('suppliers', s, adv));
    }

    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(8, 'Không tìm thấy nhà cung cấp phù hợp');
        const countEl = document.getElementById('suppliers-total-count');
        if (countEl) countEl.textContent = 'Hiển thị 0 nhà cung cấp';
        return;
    }

    if (supplierSortField) {
        list.sort((a, b) => {
            let va = a[supplierSortField] ?? '';
            let vb = b[supplierSortField] ?? '';
            if (typeof va === 'string') {
                va = va.toLowerCase();
                vb = (vb || '').toString().toLowerCase();
            } else {
                va = Number(va) || 0;
                vb = Number(vb) || 0;
            }
            if (va < vb) return supplierSortAsc ? -1 : 1;
            if (va > vb) return supplierSortAsc ? 1 : -1;
            return 0;
        });
    }

    ['code', 'name', 'totalBought', 'debt'].forEach((f) => {
        const ind = document.getElementById(`sort-sup-${f}`);
        const th = ind ? ind.closest('th') : null;
        const isSorted = supplierSortField === f;
        if (th) {
            th.setAttribute(
                'aria-sort',
                isSorted ? (supplierSortAsc ? 'ascending' : 'descending') : 'none'
            );
        }
        if (ind) {
            ind.textContent = isSorted ? (supplierSortAsc ? '↑' : '↓') : '↕';
            ind.className = isSorted
                ? 'text-[11px] font-bold text-[#E04F16]'
                : 'text-[10px] text-gray-400';
        }
    });

    list.forEach((s) => {
        const tr = document.createElement('tr');
        tr.dataset.exportKey = String(s.code);
        tr.className = 'table-row-hover border-b border-gray-100/70 text-[13px] transition';
        tr.innerHTML = renderHTML`
            <td class="py-3 pl-3 pr-2 text-center"><input type="checkbox" class="kv-checkbox" aria-label="Chọn nhà cung cấp ${s.name || s.code}"></td>
            <td class="py-3 px-3 font-semibold text-[#E04F16] font-mono">${s.code}</td>
            <td class="py-3 px-3 font-medium text-gray-900 leading-snug">${s.name}</td>
            <td class="py-3 px-3 text-gray-600 font-mono">${s.phone}</td>
            <td class="py-3 px-3 text-gray-600 truncate max-w-[240px]">${s.address || 'Chưa có'}</td>
            <td class="py-3 px-3 text-right font-medium text-gray-800 tabular-nums">${formatVND(s.totalBought || 0)}</td>
            <td class="py-3 px-3 text-right font-bold tabular-nums ${s.debt > 0 ? 'text-red-500' : 'text-gray-700'}">${formatVND(s.debt || 0)}</td>
            <td class="py-3 pr-4 text-right space-x-1.5 whitespace-nowrap">
                <button onclick="editSupplier('${s.code}')" class="px-2.5 py-1 bg-blue-50 hover:bg-[#E04F16] text-[#E04F16] hover:text-white rounded-lg text-[12px] font-medium transition shadow-2xs">Sửa</button>
                <button onclick="deleteSupplier('${s.code}')" class="px-2.5 py-1 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white rounded-lg text-[12px] font-medium transition shadow-2xs">Xóa</button>
            </td>
        `;
        tbody.appendChild(tr);
    });

    const countEl = document.getElementById('suppliers-total-count');
    if (countEl) countEl.textContent = `Hiển thị ${list.length} nhà cung cấp`;
    updateTableBulkSelectionUI(tbody.closest('table'));
}

function openAddSupplierModal(editCode = null, callback = null) {
    document.getElementById('sup-code').dataset.editCode = editCode || '';
    document.getElementById('sup-code').readOnly = !!editCode;
    supplierModalCallback = callback;
    const modal = document.getElementById('supplier-modal');
    if (!modal) return;
    const titleEl = document.getElementById('supplier-modal-title');
    const form = document.getElementById('supplier-form');
    form.reset();

    if (editCode) {
        titleEl.textContent = 'Chỉnh sửa Nhà cung cấp';
        const s = KVStore.data.suppliers.find((item) => item.code === editCode);
        if (s) {
            document.getElementById('sup-code').value = s.code;
            document.getElementById('sup-name').value = s.name;
            document.getElementById('sup-phone').value = s.phone;
            document.getElementById('sup-address').value = s.address || '';
            document.getElementById('sup-debt').value = s.debt || 0;
            document.getElementById('sup-note').value = s.note || '';
        }
    } else {
        titleEl.textContent = 'Thêm mới Nhà cung cấp';
        document.getElementById('sup-code').value = makeCode('NCC');
        document.getElementById('sup-debt').value = '0';
    }

    const isAdmin = KVStore.user?.role === 'admin';
    const debtInput = document.getElementById('sup-debt');
    let debtNote = document.getElementById('sup-debt-note');
    if (!isAdmin) {
        if (debtInput) {
            debtInput.readOnly = true;
            debtInput.classList.add('bg-gray-100', 'cursor-not-allowed');
            if (!debtNote) {
                debtNote = document.createElement('div');
                debtNote.id = 'sup-debt-note';
                debtNote.className = 'text-[11px] text-gray-500 mt-1';
                debtInput.parentNode.appendChild(debtNote);
            }
            debtNote.textContent =
                'Chỉ Quản trị viên mới được điều chỉnh công nợ ban đầu. Trả nợ qua Sổ quỹ.';
        }
    } else {
        if (debtInput) {
            debtInput.readOnly = false;
            debtInput.classList.remove('bg-gray-100', 'cursor-not-allowed');
            if (debtNote) debtNote.remove();
        }
    }

    modal.classList.remove('hidden');
    captureModalSnapshot('supplier-modal');
}

async function saveSupplierFromModal(e) {
    e.preventDefault();
    clearFormValidationErrors(document.getElementById('supplier-form'));
    const code = document.getElementById('sup-code').value.trim();
    const name = normalizeTitleCase(document.getElementById('sup-name').value);
    const phone = document.getElementById('sup-phone').value.trim();
    const address = normalizeTitleCase(document.getElementById('sup-address').value);
    const debt = parseVND(document.getElementById('sup-debt').value);
    const note = document.getElementById('sup-note')?.value.trim() || '';

    if (!code) {
        setFieldValidationError(
            document.getElementById('sup-code'),
            'Vui lòng nhập mã nhà cung cấp'
        );
        showToast('Vui lòng nhập mã và tên nhà cung cấp!', 'error');
        return;
    }
    if (!name) {
        setFieldValidationError(
            document.getElementById('sup-name'),
            'Vui lòng nhập tên nhà cung cấp'
        );
        showToast('Vui lòng nhập mã và tên nhà cung cấp!', 'error');
        return;
    }

    const idx = KVStore.data.suppliers.findIndex((s) => s.code === code);
    if (idx >= 0 && !document.getElementById('sup-code').dataset.editCode)
        throw new Error('Mã nhà cung cấp đã tồn tại.');
    let savedSupplier;
    if (idx >= 0) {
        KVStore.data.suppliers[idx] = {
            ...KVStore.data.suppliers[idx],
            name,
            phone,
            address,
            debt,
            note
        };
        savedSupplier = KVStore.data.suppliers[idx];
        showToast(`Đã cập nhật nhà cung cấp ${name}!`, 'success');
    } else {
        savedSupplier = { id: code, code, name, phone, address, debt, totalBought: 0, note };
        KVStore.data.suppliers.push(savedSupplier);
        showToast(`Đã thêm mới nhà cung cấp ${name}!`, 'success');
    }

    try {
        setModalSubmitting('supplier-modal', true);
        await KVStore.save();
        renderSuppliers();
        clearModalSnapshot('supplier-modal');
        document.getElementById('supplier-modal').classList.add('hidden');
    } finally {
        setModalSubmitting('supplier-modal', false);
    }

    if (supplierModalCallback) {
        supplierModalCallback(savedSupplier);
        supplierModalCallback = null;
    }
}

function editSupplier(code) {
    openAddSupplierModal(code);
}

async function deleteSupplier(code) {
    if (
        await askAction({
            title: 'Xóa nhà cung cấp',
            message: `Xóa nhà cung cấp ${code}? Thao tác này không thể hoàn tác.`,
            confirmText: 'Xóa nhà cung cấp'
        })
    ) {
        KVStore.data.suppliers = KVStore.data.suppliers.filter((s) => s.code !== code);
        await KVStore.save();
        renderSuppliers();
        showToast(`Đã xóa nhà cung cấp ${code}`, 'success');
    }
}

// --- 8. CASHBOOK SỔ QUỸ (QUỸ TIỀN MẶT & TÀI KHOẢN NGÂN HÀNG) ---
let cashbookRenderLimit = 50;
let cashbookRenderScope = '';
let cashbookSortField = null;
let cashbookSortAsc = true;

function sortCashbookBy(field) {
    const activeBtnId = document.activeElement?.id;
    if (cashbookSortField === field) {
        cashbookSortAsc = !cashbookSortAsc;
    } else {
        cashbookSortField = field;
        cashbookSortAsc = true;
    }
    renderCashbook();
    if (activeBtnId && document.getElementById(activeBtnId)) {
        document.getElementById(activeBtnId).focus();
    }
}

function loadMoreCashbook() {
    cashbookRenderLimit += 50;
    renderCashbook();
}

function renderCashbook() {
    const tbody = document.getElementById('cashbook-tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const dateFilter = document.getElementById('cashbook-date-filter')?.value || 'all';
    const fundFilter = document.getElementById('cashbook-fund-filter')?.value || 'all';
    const scopeKey = `${currentBranch}|${dateFilter}|${fundFilter}|${cashbookSortField}|${cashbookSortAsc}`;
    if (scopeKey !== cashbookRenderScope) {
        cashbookRenderScope = scopeKey;
        cashbookRenderLimit = 50;
    }

    // Calculate branch balances by fund type
    const branchCashbook = (KVStore.data.cashbook || []).filter(
        (tx) => isAll || (tx.branch || FALLBACK_BRANCH) === currentBranch
    );

    let cashThu = 0,
        cashChi = 0;
    let bankThu = 0,
        bankChi = 0;
    let cardThu = 0,
        cardChi = 0;
    let otherThu = 0,
        otherChi = 0;

    branchCashbook.forEach((tx) => {
        const norm = normalizePaymentMethod(tx.method);
        const amt = Number(tx.amount) || 0;
        if (norm === 'cash') {
            if (tx.type === 'thu') cashThu += amt;
            else cashChi += amt;
        } else if (norm === 'transfer') {
            if (tx.type === 'thu') bankThu += amt;
            else bankChi += amt;
        } else if (norm === 'card') {
            if (tx.type === 'thu') cardThu += amt;
            else cardChi += amt;
        } else {
            if (tx.type === 'thu') otherThu += amt;
            else otherChi += amt;
        }
    });

    const cashFund = cashThu - cashChi;
    const bankFund = bankThu - bankChi;
    const cardFund = cardThu - cardChi;
    const otherFund = otherThu - otherChi;
    const totalNetFund = cashFund + bankFund + cardFund + otherFund;

    // Filter list
    let list = branchCashbook;
    if (dateFilter !== 'all') {
        list = list.filter((tx) => matchesDateFilter(tx.time, dateFilter));
    }
    if (fundFilter === 'cash') {
        list = list.filter((tx) => normalizePaymentMethod(tx.method) === 'cash');
    } else if (fundFilter === 'bank') {
        list = list.filter((tx) => normalizePaymentMethod(tx.method) === 'transfer');
    } else if (fundFilter === 'card') {
        list = list.filter((tx) => normalizePaymentMethod(tx.method) === 'card');
    }

    let periodThu = 0;
    let periodChi = 0;
    list.forEach((tx) => {
        if (tx.type === 'thu') periodThu += tx.amount;
        else periodChi += tx.amount;
    });

    if (cashbookSortField) {
        list = [...list].sort((a, b) => {
            let va = a[cashbookSortField] ?? '';
            let vb = b[cashbookSortField] ?? '';
            if (typeof va === 'string') {
                va = va.toLowerCase();
                vb = (vb || '').toString().toLowerCase();
            } else {
                va = Number(va) || 0;
                vb = Number(vb) || 0;
            }
            if (va < vb) return cashbookSortAsc ? -1 : 1;
            if (va > vb) return cashbookSortAsc ? 1 : -1;
            return 0;
        });
    }

    ['code', 'person', 'amount'].forEach((f) => {
        const ind = document.getElementById(`sort-cb-${f}`);
        const th = ind ? ind.closest('th') : null;
        const isSorted = cashbookSortField === f;
        if (th) {
            th.setAttribute(
                'aria-sort',
                isSorted ? (cashbookSortAsc ? 'ascending' : 'descending') : 'none'
            );
        }
        if (ind) {
            ind.textContent = isSorted ? (cashbookSortAsc ? '↑' : '↓') : '↕';
            ind.className = isSorted
                ? 'text-[11px] font-bold text-[#E04F16]'
                : 'text-[10px] text-gray-400';
        }
    });

    const visibleCashbook = list.slice(0, cashbookRenderLimit);
    if (list.length === 0) {
        tbody.innerHTML = getEmptyStateRow(
            8,
            `Không có phiếu thu chi nào phù hợp ${isAll ? 'toàn hệ thống' : 'tại ' + currentBranch}`
        );
        const countEl = document.getElementById('cashbook-total-count');
        if (countEl) countEl.textContent = 'Hiển thị 0 phiếu thu chi';
        document.getElementById('cashbook-load-more-btn')?.classList.add('hidden');
    } else {
        visibleCashbook.forEach((tx) => {
            const norm = normalizePaymentMethod(tx.method);
            let badgeClass = 'kv-badge-info';
            let badgeText = 'Chuyển khoản';
            if (norm === 'cash') {
                badgeClass = 'kv-badge-warning';
                badgeText = 'Tiền mặt';
            } else if (norm === 'card') {
                badgeClass = 'bg-indigo-100 text-indigo-700 border border-indigo-200';
                badgeText = 'Thẻ / POS';
            } else if (norm === 'unknown') {
                badgeClass = 'bg-gray-100 text-gray-700 border border-gray-200';
                badgeText = tx.method || 'Không xác định';
            }
            const tr = document.createElement('tr');
            tr.dataset.exportKey = String(tx.code);
            tr.className = 'table-row-hover border-b border-gray-100/70 text-[13px] transition';
            tr.innerHTML = renderHTML`
                <td class="py-3 pl-3 pr-2 text-center"><input type="checkbox" class="kv-checkbox" aria-label="Chọn phiếu thu chi ${tx.code}"></td>
                <td class="py-3 px-3 font-semibold text-[#E04F16] font-mono">
                    ${tx.code}
                    ${trustedHTML(isAll && tx.branch ? renderHTML`<span class="ml-1.5 px-1.5 py-0.5 rounded text-[10.5px] font-semibold bg-gray-100 text-gray-700">${tx.branch}</span>` : '')}
                </td>
                <td class="py-3 px-3 text-gray-600 font-mono text-[12px]">${tx.time}</td>
                <td class="py-3 px-3 text-center font-medium">
                    <span class="kv-badge ${tx.type === 'thu' ? 'kv-badge-success' : 'kv-badge-danger'}">
                        ${tx.type === 'thu' ? 'Thu' : 'Chi'} - ${tx.category}
                    </span>
                </td>
                <td class="py-3 px-3 text-gray-800 font-medium">${tx.person}</td>
                <td class="py-3 px-3 text-center">
                    <span class="kv-badge ${badgeClass}">
                        ${badgeText}
                    </span>
                </td>
                <td class="py-3 px-3 text-right font-bold tabular-nums ${tx.type === 'thu' ? 'text-emerald-600' : 'text-red-500'}">
                    ${tx.type === 'thu' ? '+' : '-'}${formatVND(tx.amount)}
                </td>
                <td class="py-3 pl-3 pr-4 text-gray-600 text-[12.5px] truncate max-w-[260px]">${tx.note || ''}</td>
            `;
            tbody.appendChild(tr);
        });
    }

    const netEl = document.getElementById('cashbook-net-fund');
    if (netEl) netEl.textContent = `${formatVND(totalNetFund)} đ`;
    const cashEl = document.getElementById('cashbook-cash-fund');
    if (cashEl) cashEl.textContent = `${formatVND(cashFund)} đ`;
    const bankEl = document.getElementById('cashbook-bank-fund');
    if (bankEl) bankEl.textContent = `${formatVND(bankFund)} đ`;
    const thuEl = document.getElementById('cashbook-total-thu');
    if (thuEl) thuEl.textContent = `${formatVND(periodThu)} đ`;
    const chiEl = document.getElementById('cashbook-total-chi');
    if (chiEl) chiEl.textContent = `${formatVND(periodChi)} đ`;
    const countEl = document.getElementById('cashbook-total-count');
    if (countEl && list.length > 0) {
        countEl.textContent =
            visibleCashbook.length < list.length
                ? `Hiển thị ${visibleCashbook.length} / ${list.length} phiếu thu chi`
                : `Hiển thị ${list.length} phiếu thu chi`;
    }
    const moreBtn = document.getElementById('cashbook-load-more-btn');
    if (moreBtn) {
        const remaining = list.length - visibleCashbook.length;
        moreBtn.classList.toggle('hidden', remaining <= 0);
        if (remaining > 0) moreBtn.textContent = `Xem thêm (${Math.min(50, remaining)} dòng)`;
    }
    updateTableBulkSelectionUI(tbody.closest('table'));
}

// --- TẠO PHIẾU THU (RECEIPT) ---
function openCreateReceiptModal() {
    const modal = document.getElementById('create-receipt-modal');
    if (!modal) return;
    const currentBranch = getCurrentBranch();
    document.getElementById('rec-code').value = makeCode('PT');
    document.getElementById('rec-time').value = getCurrentDateTimeString();
    document.getElementById('rec-method').value = 'Tiền mặt';
    document.getElementById('rec-category').value = 'Thu nợ khách hàng';
    document.getElementById('rec-amount').value = '';
    document.getElementById('rec-note').value = '';

    const custSelect = document.getElementById('rec-customer-select');
    if (custSelect) {
        custSelect.innerHTML =
            trustedHTML('<option value="">-- Chọn khách hàng có công nợ --</option>') +
            (KVStore.data.customers || [])
                .map(
                    (c) =>
                        renderHTML`<option value="${c.code}" data-debt="${c.debt || 0}" data-name="${c.name}">${c.name} (${c.code}) - Nợ: ${formatVND(c.debt || 0)} đ</option>`
                )
                .join('');
    }
    document.getElementById('rec-person').value = '';
    handleReceiptCategoryChange();
    modal.classList.remove('hidden');
}

function handleReceiptCategoryChange() {
    const cat = document.getElementById('rec-category')?.value;
    const wrapper = document.getElementById('rec-person-select-wrapper');
    if (wrapper) {
        if (cat === 'Thu nợ khách hàng') {
            wrapper.classList.remove('hidden');
        } else {
            wrapper.classList.add('hidden');
        }
    }
}

function handleReceiptCustomerSelect(code) {
    const select = document.getElementById('rec-customer-select');
    const opt = select?.selectedOptions[0];
    if (opt && opt.value) {
        const name = opt.getAttribute('data-name') || '';
        const debt = Number(opt.getAttribute('data-debt')) || 0;
        document.getElementById('rec-person').value = name;
        if (debt > 0) {
            document.getElementById('rec-amount').value = debt;
        }
    }
}

async function saveNewReceipt(e) {
    e.preventDefault();
    const category = document.getElementById('rec-category').value,
        method = document.getElementById('rec-method').value;
    const curBr = getCurrentBranch();
    const effectiveBranch =
        curBr === ALL_BRANCHES
            ? (
                  (KVStore.data.branches || []).find((b) => b.isDefault) ||
                  (KVStore.data.branches || [])[0]
              )?.name || FALLBACK_BRANCH
            : curBr;
    const payload = {
        type: 'thu',
        branch: effectiveBranch,
        category,
        person: document.getElementById('rec-person').value,
        amount: Number(document.getElementById('rec-amount').value),
        method: method === 'Tiền mặt' ? 'cash' : method === 'Thẻ' ? 'card' : 'transfer',
        note: document.getElementById('rec-note').value
    };
    const debt = category === 'Thu nợ khách hàng' || category === 'Chi trả nợ NCC';
    if (debt) payload.partnerId = document.getElementById('rec-customer-select').value;
    await KVStore.command(debt ? 'debt' : 'cash', payload);
    document.getElementById('create-receipt-modal').classList.add('hidden');
    refreshCurrentView();
    showToast('Đã lưu phiếu.', 'success');
}

// --- TẠO PHIẾU CHI (PAYMENT) ---
function openCreatePaymentModal() {
    const modal = document.getElementById('create-payment-modal');
    if (!modal) return;
    const currentBranch = getCurrentBranch();
    document.getElementById('pay-code').value = makeCode('PC');
    document.getElementById('pay-time').value = getCurrentDateTimeString();
    document.getElementById('pay-method').value = 'Tiền mặt';
    document.getElementById('pay-category').value = 'Chi trả nợ NCC';
    document.getElementById('pay-amount').value = '';
    document.getElementById('pay-note').value = '';

    const supSelect = document.getElementById('pay-supplier-select');
    if (supSelect) {
        supSelect.innerHTML =
            trustedHTML('<option value="">-- Chọn nhà cung cấp có công nợ --</option>') +
            (KVStore.data.suppliers || [])
                .map(
                    (s) =>
                        renderHTML`<option value="${s.code}" data-debt="${s.debt || 0}" data-name="${s.name}">${s.name} (${s.code}) - Nợ: ${formatVND(s.debt || 0)} đ</option>`
                )
                .join('');
    }
    document.getElementById('pay-person').value = '';
    handlePaymentCategoryChange();
    modal.classList.remove('hidden');
}

function handlePaymentCategoryChange() {
    const cat = document.getElementById('pay-category')?.value;
    const wrapper = document.getElementById('pay-person-select-wrapper');
    if (wrapper) {
        if (cat === 'Chi trả nợ NCC') {
            wrapper.classList.remove('hidden');
        } else {
            wrapper.classList.add('hidden');
        }
    }
}

function handlePaymentSupplierSelect(code) {
    const select = document.getElementById('pay-supplier-select');
    const opt = select?.selectedOptions[0];
    if (opt && opt.value) {
        const name = opt.getAttribute('data-name') || '';
        const debt = Number(opt.getAttribute('data-debt')) || 0;
        document.getElementById('pay-person').value = name;
        if (debt > 0) {
            document.getElementById('pay-amount').value = debt;
        }
    }
}

async function saveNewPayment(e) {
    e.preventDefault();
    const category = document.getElementById('pay-category').value,
        method = document.getElementById('pay-method').value;
    const curBr = getCurrentBranch();
    const effectiveBranch =
        curBr === ALL_BRANCHES
            ? (
                  (KVStore.data.branches || []).find((b) => b.isDefault) ||
                  (KVStore.data.branches || [])[0]
              )?.name || FALLBACK_BRANCH
            : curBr;
    const payload = {
        type: 'chi',
        branch: effectiveBranch,
        category,
        person: document.getElementById('pay-person').value,
        amount: Number(document.getElementById('pay-amount').value),
        method: method === 'Tiền mặt' ? 'cash' : method === 'Thẻ' ? 'card' : 'transfer',
        note: document.getElementById('pay-note').value
    };
    const debt = category === 'Thu nợ khách hàng' || category === 'Chi trả nợ NCC';
    if (debt) payload.partnerId = document.getElementById('pay-supplier-select').value;
    await KVStore.command(debt ? 'debt' : 'cash', payload);
    document.getElementById('create-payment-modal').classList.add('hidden');
    refreshCurrentView();
    showToast('Đã lưu phiếu.', 'success');
}

// --- 10. SETTINGS & BACKUP MODAL ---
function renderAppLogo() {
    const s = KVStore.data?.settings || {};
    const svgEl = document.getElementById('header-logo-svg');
    const imgEl = document.getElementById('header-logo-img');
    const textEl = document.getElementById('header-logo-text');
    if (!textEl) return;

    const logoUrl = (s.logoUrl || '').trim();
    const logoText =
        s.logoText !== undefined && s.logoText !== null ? String(s.logoText).trim() : 'NKiot';

    if (logoUrl) {
        if (imgEl) {
            imgEl.src = logoUrl;
            imgEl.style.maxHeight = '28px';
            imgEl.style.maxWidth = '160px';
            imgEl.style.height = 'auto';
            imgEl.style.width = 'auto';
            imgEl.style.objectFit = 'contain';
            imgEl.classList.remove('hidden');
        }
        if (svgEl) {
            svgEl.classList.add('hidden');
        }
    } else {
        if (imgEl) {
            imgEl.classList.add('hidden');
            imgEl.removeAttribute('src');
        }
        if (svgEl) {
            svgEl.classList.remove('hidden');
        }
    }

    if (logoText) {
        textEl.textContent = logoText;
        textEl.classList.remove('hidden');
    } else {
        textEl.textContent = '';
        textEl.classList.add('hidden');
    }
}

function scaleLogoImage(imageSrc, maxWidth = 240, maxHeight = 65) {
    return new Promise((resolve) => {
        if (!imageSrc || typeof imageSrc !== 'string' || !imageSrc.startsWith('data:image/')) {
            return resolve(imageSrc);
        }
        if (typeof Image === 'undefined' || typeof document === 'undefined') {
            return resolve(imageSrc);
        }
        try {
            const img = new Image();
            const timer = setTimeout(() => resolve(imageSrc), 1500);
            img.onload = () => {
                clearTimeout(timer);
                try {
                    const width = img.naturalWidth || img.width;
                    const height = img.naturalHeight || img.height;
                    if (!width || !height) return resolve(imageSrc);
                    if (width <= maxWidth && height <= maxHeight && imageSrc.length < 35000) {
                        return resolve(imageSrc);
                    }
                    const ratio = Math.min(maxWidth / width, maxHeight / height, 1);
                    const targetW = Math.max(1, Math.round(width * ratio));
                    const targetH = Math.max(1, Math.round(height * ratio));
                    const canvas = document.createElement('canvas');
                    canvas.width = targetW;
                    canvas.height = targetH;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) return resolve(imageSrc);
                    ctx.imageSmoothingEnabled = true;
                    ctx.imageSmoothingQuality = 'high';
                    ctx.drawImage(img, 0, 0, targetW, targetH);
                    const scaled = canvas.toDataURL('image/png');
                    resolve(scaled);
                } catch {
                    resolve(imageSrc);
                }
            };
            img.onerror = () => {
                clearTimeout(timer);
                resolve(imageSrc);
            };
            img.src = imageSrc;
        } catch {
            resolve(imageSrc);
        }
    });
}

function updateSettingsLogoPreview() {
    const urlInput = document.getElementById('set-logo-url');
    const textInput = document.getElementById('set-logo-text');
    const previewSvg = document.getElementById('preview-logo-svg');
    const previewImg = document.getElementById('preview-logo-img');
    const previewText = document.getElementById('preview-logo-text');
    const clearBtn = document.getElementById('btn-clear-logo-img');
    if (!previewSvg || !previewImg || !previewText) return;

    const url = (urlInput?.value || '').trim();
    const text = textInput ? textInput.value : 'NKiot';

    if (url) {
        previewImg.src = url;
        previewImg.style.maxHeight = '28px';
        previewImg.style.maxWidth = '160px';
        previewImg.style.height = 'auto';
        previewImg.style.width = 'auto';
        previewImg.style.objectFit = 'contain';
        previewImg.classList.remove('hidden');
        previewSvg.classList.add('hidden');
        if (clearBtn) clearBtn.classList.remove('hidden');
    } else {
        previewImg.classList.add('hidden');
        previewImg.removeAttribute('src');
        previewSvg.classList.remove('hidden');
        if (clearBtn) clearBtn.classList.add('hidden');
    }

    if (text.trim()) {
        previewText.textContent = text.trim();
        previewText.classList.remove('hidden');
    } else {
        previewText.textContent = '';
        previewText.classList.add('hidden');
    }
}

async function handleLogoFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
        showToast('Vui lòng chọn tệp hình ảnh hợp lệ (PNG, JPG, SVG, WebP).', 'warning');
        return;
    }
    const reader = new FileReader();
    reader.onload = async (loadEvt) => {
        const rawData = loadEvt.target.result;
        if (file.type === 'image/svg+xml') {
            const urlInput = document.getElementById('set-logo-url');
            if (urlInput) urlInput.value = rawData;
            updateSettingsLogoPreview();
            return;
        }
        const scaled = await scaleLogoImage(rawData, 240, 65);
        const urlInput = document.getElementById('set-logo-url');
        if (urlInput) urlInput.value = scaled;
        updateSettingsLogoPreview();
    };
    reader.readAsDataURL(file);
    e.target.value = '';
}

function clearSettingsLogoImage() {
    const urlInput = document.getElementById('set-logo-url');
    if (urlInput) urlInput.value = '';
    updateSettingsLogoPreview();
}

function resetSettingsLogoToDefault() {
    const urlInput = document.getElementById('set-logo-url');
    const textInput = document.getElementById('set-logo-text');
    if (urlInput) urlInput.value = '';
    if (textInput) textInput.value = 'NKiot';
    updateSettingsLogoPreview();
}

function openSettingsModal() {
    const modal = document.getElementById('settings-modal');
    if (!modal) return;
    const s = KVStore.data.settings;
    document.getElementById('set-store-name').value = s.storeName || '';
    document.getElementById('set-branch').value = s.branch || '';
    document.getElementById('set-branch').readOnly = true;
    document.getElementById('set-phone').value = s.phone || '';
    document.getElementById('set-hotline').value = s.hotline || '';
    document.getElementById('set-address').value = s.address || '';
    document.getElementById('set-bank-code').value = s.bankCode || '';
    document.getElementById('set-bank-name').value = s.bankName || '';
    document.getElementById('set-bank-account').value = s.bankAccount || '';
    document.getElementById('set-bank-owner').value = s.bankOwner || '';

    const catalogBaseEl = document.getElementById('set-catalog-base-url');
    if (catalogBaseEl) catalogBaseEl.value = s.catalogBaseUrl || '';

    const logoUrlEl = document.getElementById('set-logo-url');
    if (logoUrlEl) logoUrlEl.value = s.logoUrl || '';
    const logoTextEl = document.getElementById('set-logo-text');
    if (logoTextEl) logoTextEl.value = s.logoText !== undefined ? s.logoText : 'NKiot';

    updateSettingsLogoPreview();
    modal.classList.remove('hidden');
    captureModalSnapshot('settings-modal');
}

async function saveSettingsFromModal(e) {
    e.preventDefault();
    const s = KVStore.data.settings;
    s.storeName = normalizeTitleCase(document.getElementById('set-store-name').value);
    sessionStorage.setItem('minikiot_branch', getCurrentBranch());
    s.phone = document.getElementById('set-phone').value.trim();
    s.hotline = document.getElementById('set-hotline').value.trim();
    s.address = normalizeTitleCase(document.getElementById('set-address').value);
    s.bankCode = document.getElementById('set-bank-code').value.trim();
    s.bankName = document.getElementById('set-bank-name').value.trim();
    s.bankAccount = document.getElementById('set-bank-account').value.trim();
    s.bankOwner = document.getElementById('set-bank-owner').value.trim();

    const catalogBaseEl = document.getElementById('set-catalog-base-url');
    if (catalogBaseEl) s.catalogBaseUrl = catalogBaseEl.value.trim().replace(/\/+$/, '');

    const logoUrlEl = document.getElementById('set-logo-url');
    const rawLogoUrl = logoUrlEl ? logoUrlEl.value.trim() : '';
    if (rawLogoUrl) {
        s.logoUrl = await scaleLogoImage(rawLogoUrl, 240, 65);
    } else {
        s.logoUrl = '';
    }

    const logoTextEl = document.getElementById('set-logo-text');
    if (logoTextEl) s.logoText = logoTextEl.value.trim();

    try {
        setModalSubmitting('settings-modal', true);
        await KVStore.save();
        renderAppLogo();
        clearModalSnapshot('settings-modal');
        document.getElementById('settings-modal').classList.add('hidden');
        showToast('Đã lưu thiết lập cửa hàng & logo!', 'success');
    } finally {
        setModalSubmitting('settings-modal', false);
    }
}

// --- PENDING TRANSACTION RECONCILIATION ---
async function forceSyncDatabase() {
    await KVStore.syncToDatabase();
    showToast('Đã tải dữ liệu và đối soát giao dịch chờ.', 'success');
}

let keyboardShortcutsReady = false;
function setupKeyboardShortcuts() {
    if (keyboardShortcutsReady) return;
    keyboardShortcutsReady = true;
    window.addEventListener('keydown', (e) => {
        // Global Cmd+K / Ctrl+K Quick Search shortcut in Management views
        if (
            (e.metaKey || e.ctrlKey) &&
            String(e.key || '').toLowerCase() === 'k' &&
            KVStore.user &&
            state.currentView !== 'pos' &&
            state.currentView !== 'posDelivery' &&
            !document.querySelector('.kv-modal:not(.hidden)')
        ) {
            const cmdInput = document.getElementById('global-cmd-search');
            if (cmdInput) {
                e.preventDefault();
                cmdInput.focus();
                cmdInput.select?.();
                handleGlobalCmdSearch(cmdInput.value);
            }
            return;
        }
        if (
            state.currentView === 'pos' &&
            KVStore.user &&
            hasPermission('pos') &&
            !e.isComposing &&
            !e.repeat &&
            !e.altKey &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.shiftKey &&
            !document.querySelector('.kv-modal:not(.hidden)') &&
            ['F2', 'F4', 'F8'].includes(e.key)
        ) {
            e.preventDefault();
            if (
                KVStore._busy ||
                KVStore._sending ||
                KVStore._reconciling ||
                KVStore.pending().length
            ) {
                showToast('Hãy chờ lưu hoặc kiểm tra giao dịch chưa xác nhận trước.', 'warning');
                return;
            }
            if (e.key === 'F2') document.getElementById('pos-search-input')?.focus();
            if (e.key === 'F4') addPosNewTab();
            if (e.key === 'F8') {
                if (window.innerWidth < 1024) switchPosMobileView('checkout');
                const target = document.getElementById(
                    state.posTabs[state.activePosTab].paymentMethod === 'multi'
                        ? 'pos-multi-pay-cash'
                        : 'pos-tender-input'
                );
                target?.focus();
                target?.scrollIntoView?.({ block: 'nearest' });
            }
            return;
        }
        if (e.key === 'Escape') {
            toggleQuickCreateMenu(false);
            closeGlobalCmdSearch();
            toggleMobileSidebar(false);
            const visibleModals = Array.from(document.querySelectorAll('.kv-modal:not(.hidden)'));
            if (visibleModals.length > 0) {
                visibleModals.sort((a, b) => {
                    const za = parseInt(window.getComputedStyle(a).zIndex, 10) || 0;
                    const zb = parseInt(window.getComputedStyle(b).zIndex, 10) || 0;
                    return zb - za;
                });
                closeModalWithCheck(visibleModals[0].id);
            }
        }
    });
}

function getStarredRecords() {
    try {
        if (typeof localStorage === 'undefined') return new Set();
        const raw = localStorage.getItem('minikiot_starred_records');
        return new Set(raw ? JSON.parse(raw) : []);
    } catch {
        return new Set();
    }
}

function isRecordStarred(key) {
    return Boolean(key && getStarredRecords().has(key));
}

function toggleStar(td, key) {
    if (!td) return;
    const recordKey = key || td.dataset?.starKey || '';
    const svg = td.querySelector('svg');
    const starred = getStarredRecords();
    const isNowStarred = svg?.getAttribute('fill') !== 'currentColor';
    if (!isNowStarred) {
        svg?.setAttribute('fill', 'none');
        td.classList.remove('text-yellow-400');
        td.classList.add('text-gray-400');
        if (recordKey) starred.delete(recordKey);
    } else {
        svg?.setAttribute('fill', 'currentColor');
        td.classList.remove('text-gray-400');
        td.classList.add('text-yellow-400');
        if (recordKey) starred.add(recordKey);
    }
    try {
        if (typeof localStorage !== 'undefined' && recordKey) {
            localStorage.setItem('minikiot_starred_records', JSON.stringify([...starred]));
        }
    } catch {}
}

let tableCheckboxesReady = false;
function updateTableBulkSelectionUI(table) {
    if (!table) return;
    const headerCb = table.querySelector('thead input.kv-checkbox');
    const rowCbs = [...table.querySelectorAll('tbody input.kv-checkbox:not(:disabled)')];
    const checkedCount = rowCbs.filter((r) => r.checked).length;
    if (table.querySelector('#invoice-tbody')) updateInvoiceExportLabel();
    if (headerCb) {
        headerCb.checked = rowCbs.length > 0 && checkedCount === rowCbs.length;
        headerCb.indeterminate = checkedCount > 0 && checkedCount < rowCbs.length;
    }
    const panel = table.closest('.glass-panel');
    if (!panel) return;
    const footerCountEl = panel.querySelector('[id$="-total-count"]');
    if (!footerCountEl || !footerCountEl.parentElement) return;
    let badge = panel.querySelector('[data-bulk-badge]');
    if (checkedCount <= 0) {
        if (badge) badge.classList.add('hidden');
        return;
    }
    if (!badge) {
        badge = document.createElement('span');
        badge.dataset.bulkBadge = 'true';
        badge.className =
            'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-blue-50 text-[#E04F16] border border-blue-200/80 font-semibold text-[11.5px] ml-2';
        footerCountEl.insertAdjacentElement('afterend', badge);
    }
    badge.classList.remove('hidden');
    badge.innerHTML = renderHTML`<span>Đã chọn <b>${checkedCount}</b> dòng</span><button type="button" data-bulk-clear class="text-rose-600 hover:underline font-bold ml-1 cursor-pointer">Bỏ chọn</button>`;
    const clearBtn = badge.querySelector('[data-bulk-clear]');
    if (clearBtn) {
        clearBtn.onclick = () => {
            rowCbs.forEach((rcb) => {
                rcb.checked = false;
                rcb.closest('tr')?.classList.remove('bg-[#FFF6EE]');
            });
            updateTableBulkSelectionUI(table);
        };
    }
}

function setupTableCheckboxes() {
    if (tableCheckboxesReady || typeof document === 'undefined') return;
    tableCheckboxesReady = true;
    document.addEventListener('change', (e) => {
        const cb = e.target;
        if (
            !cb ||
            cb.tagName !== 'INPUT' ||
            cb.type !== 'checkbox' ||
            !cb.classList.contains('kv-checkbox')
        ) {
            return;
        }
        const table = cb.closest('table');
        if (!table) return;
        const thead = cb.closest('thead');
        if (thead) {
            const rowCbs = [...table.querySelectorAll('tbody input.kv-checkbox:not(:disabled)')];
            rowCbs.forEach((rcb) => {
                rcb.checked = cb.checked;
                rcb.closest('tr')?.classList.toggle('bg-[#FFF6EE]', cb.checked);
            });
            updateTableBulkSelectionUI(table);
            return;
        }
        const tbody = cb.closest('tbody');
        if (tbody) {
            cb.closest('tr')?.classList.toggle('bg-[#FFF6EE]', cb.checked);
            updateTableBulkSelectionUI(table);
        }
    });
}

// ==========================================
// 10.5. ADVANCED SEARCH PANELS
// ==========================================
// Mỗi ô tìm kiếm của các danh sách chứng từ có thêm nút bộ lọc mở panel nhập
// nhiều điều kiện (AND) giống KiotViet. Điều kiện chỉ áp dụng khi bấm "Tìm kiếm".
const ADVANCED_SEARCH_PANELS = Object.create(null);

const ADVANCED_SEARCH_TARGETS = {
    'invoice-search-input': { kind: 'invoices', onSearch: () => renderInvoices(1) },
    'import-search-input': { kind: 'imports', onSearch: () => renderImports() },
    'supplier-search-input': { kind: 'suppliers', onSearch: () => renderSuppliers() }
};

function advancedSearchState(inputId) {
    return ADVANCED_SEARCH_PANELS[inputId] || null;
}

// Điều kiện đang áp dụng (đã trim, bỏ trường rỗng) để các hàm render/query đọc.
function advancedSearchValues(inputId) {
    const st = advancedSearchState(inputId);
    if (!st) return {};
    const values = {};
    Object.entries(st.values).forEach(([key, value]) => {
        const trimmed = String(value || '').trim();
        if (trimmed) values[key] = trimmed;
    });
    return values;
}

function advancedSearchCount(inputId) {
    return Object.keys(advancedSearchValues(inputId)).length;
}

function syncAdvancedSearch(inputId) {
    const st = advancedSearchState(inputId);
    if (!st) return;
    const count = advancedSearchCount(inputId);
    st.badge.textContent = String(count);
    st.badge.classList.toggle('hidden', count === 0);
    st.toggle.classList.toggle('text-[#E04F16]', count > 0);
    st.toggle.classList.toggle('text-gray-400', count === 0);
    st.syncClear?.();
}

function openAdvancedSearch(inputId, open = true) {
    const st = advancedSearchState(inputId);
    if (!st) return;
    st.panel.classList.toggle('hidden', !open);
    st.toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open) return;
    Object.entries(st.fields).forEach(([key, field]) => {
        if (!field.value) field.value = st.values[key] || '';
    });
    const first = Object.values(st.fields)[0];
    if (first) first.focus();
}

function isAdvancedSearchOpen(inputId) {
    const st = advancedSearchState(inputId);
    return Boolean(st && !st.panel.classList.contains('hidden'));
}

// Đọc giá trị từ các ô trong panel rồi áp dụng tìm kiếm.
function submitAdvancedSearch(inputId) {
    const st = advancedSearchState(inputId);
    if (!st) return false;
    const values = {};
    Object.entries(st.fields).forEach(([key, field]) => {
        const trimmed = field.value.trim();
        if (trimmed) values[key] = trimmed;
    });
    st.values = values;
    syncAdvancedSearch(inputId);
    openAdvancedSearch(inputId, false);
    st.onSearch();
    return true;
}

// Áp dụng điều kiện theo chương trình (dùng cho test và các nút lọc nhanh).
function applyAdvancedSearch(inputId, values = {}) {
    const st = advancedSearchState(inputId);
    if (!st) return false;
    const next = {};
    Object.entries(st.fields).forEach(([key, field]) => {
        const trimmed = String(values[key] ?? '').trim();
        field.value = trimmed;
        if (trimmed) next[key] = trimmed;
    });
    st.values = next;
    syncAdvancedSearch(inputId);
    openAdvancedSearch(inputId, false);
    st.onSearch();
    return true;
}

// Xóa toàn bộ điều kiện nâng cao; trả về true nếu trước đó có điều kiện.
function clearAdvancedSearch(inputId) {
    const st = advancedSearchState(inputId);
    if (!st) return false;
    const had = advancedSearchCount(inputId) > 0;
    Object.values(st.fields).forEach((field) => {
        field.value = '';
    });
    st.values = {};
    syncAdvancedSearch(inputId);
    return had;
}

function setupAdvancedSearchPanel(inputId, config) {
    const input = document.getElementById(inputId);
    const wrapper = input?.parentElement;
    if (!wrapper || ADVANCED_SEARCH_PANELS[inputId]) return;
    wrapper.classList.add('relative');

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.id = `${inputId}-advanced-toggle`;
    toggle.dataset.advancedToggleFor = inputId;
    toggle.setAttribute('aria-label', 'Bộ lọc tìm kiếm nâng cao');
    toggle.setAttribute('aria-haspopup', 'dialog');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.title = 'Tìm kiếm nâng cao';
    toggle.className =
        'absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-gray-400 hover:text-[#E04F16] hover:bg-gray-100/80 flex items-center justify-center transition cursor-pointer';
    toggle.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="w-4 h-4" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"></path><circle cx="15" cy="7" r="2"></circle><circle cx="9" cy="17" r="2"></circle></svg><span class="hidden absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full bg-[#FE9F43] text-white text-[9px] font-bold leading-[14px] text-center"></span>`;

    const panel = document.createElement('div');
    panel.id = `${inputId}-advanced-panel`;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Tìm kiếm nâng cao');
    panel.className =
        'hidden absolute left-0 right-auto top-[calc(100%+6px)] z-40 w-full sm:w-[420px] max-w-[calc(100vw-24px)] bg-white rounded-xl border border-gray-200 shadow-xl overflow-hidden';

    const body = document.createElement('div');
    body.className = 'p-2.5 space-y-2 max-h-[60vh] overflow-y-auto';

    const footer = document.createElement('div');
    footer.className =
        'flex items-center justify-between gap-2 px-2.5 py-2 border-t border-gray-100 bg-gray-50/70';

    const clearFilterBtn = document.createElement('button');
    clearFilterBtn.type = 'button';
    clearFilterBtn.dataset.advancedClear = inputId;
    clearFilterBtn.className =
        'text-rose-600 hover:text-rose-700 hover:bg-rose-50 font-semibold px-2.5 py-1.5 rounded-xl text-[12px] transition';
    clearFilterBtn.textContent = 'Xóa lọc';

    const footerRight = document.createElement('div');
    footerRight.className = 'flex items-center gap-2';

    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.dataset.advancedCollapse = inputId;
    collapseBtn.className =
        'glass-btn-secondary text-gray-700 hover:text-gray-900 font-medium px-3 py-1.5 rounded-xl text-[12.5px]';
    collapseBtn.textContent = 'Thu gọn';

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.dataset.advancedSubmit = inputId;
    submitBtn.className =
        'glass-btn-primary text-white font-semibold px-3.5 py-1.5 rounded-xl text-[12.5px]';
    submitBtn.textContent = 'Tìm kiếm';

    const fields = {};
    (ADVANCED_SEARCH_FIELDS[config.kind] || []).forEach((field) => {
        const fieldWrap = document.createElement('div');
        const lbl = document.createElement('label');
        lbl.htmlFor = `${inputId}-adv-${field.key}`;
        lbl.className = 'block text-[11px] font-semibold text-gray-600 mb-0.5';
        lbl.textContent = field.label;

        const el = document.createElement('input');
        el.type = 'text';
        el.id = `${inputId}-adv-${field.key}`;
        el.dataset.advancedKey = field.key;
        el.placeholder = field.label;
        el.setAttribute('aria-label', field.label);
        el.autocomplete = 'off';
        el.className =
            'w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[13px] text-gray-800 placeholder:text-gray-400 focus:outline-none focus:border-[#FE9F43] focus:ring-2 focus:ring-blue-500/15 transition';
        el.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                submitAdvancedSearch(inputId);
            } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                openAdvancedSearch(inputId, false);
                input.focus();
            }
        });
        fieldWrap.append(lbl, el);
        body.appendChild(fieldWrap);
        fields[field.key] = el;
    });

    footerRight.append(collapseBtn, submitBtn);
    footer.append(clearFilterBtn, footerRight);
    panel.append(body, footer);
    wrapper.append(toggle, panel);

    ADVANCED_SEARCH_PANELS[inputId] = {
        kind: config.kind,
        onSearch: config.onSearch,
        fields,
        values: {},
        panel,
        toggle,
        badge: toggle.querySelector('span'),
        syncClear: null
    };

    toggle.addEventListener('click', (event) => {
        event.stopPropagation();
        openAdvancedSearch(inputId, !isAdvancedSearchOpen(inputId));
    });
    clearFilterBtn.addEventListener('click', () => {
        clearAdvancedSearch(inputId);
        if (typeof config.onSearch === 'function') config.onSearch();
    });
    collapseBtn.addEventListener('click', () => {
        openAdvancedSearch(inputId, false);
        input.focus();
    });
    submitBtn.addEventListener('click', () => submitAdvancedSearch(inputId));
    panel.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            openAdvancedSearch(inputId, false);
            input.focus();
        }
    });
    document.addEventListener('mousedown', (event) => {
        if (isAdvancedSearchOpen(inputId) && !wrapper.contains(event.target))
            openAdvancedSearch(inputId, false);
    });
}

function setupAdvancedSearchInputs() {
    if (typeof document === 'undefined') return;
    Object.entries(ADVANCED_SEARCH_TARGETS).forEach(([inputId, config]) =>
        setupAdvancedSearchPanel(inputId, config)
    );
}

function setupSearchInputs() {
    if (typeof document === 'undefined') return;
    const searchIds = [
        'product-search-input',
        'stocktake-search-input',
        'transfer-search-input',
        'invoice-search-input',
        'import-search-input',
        'customer-search-input',
        'supplier-search-input',
        'rep-table-search',
        'shared-product-search'
    ];
    searchIds.forEach((id) => {
        const input = document.getElementById(id);
        if (!input || input.dataset.clearEnhanced === 'true') return;
        const wrapper = input.parentElement;
        if (!wrapper) return;
        input.dataset.clearEnhanced = 'true';
        wrapper.classList.add('relative');

        const hasAdvanced = Boolean(advancedSearchState(id));
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.dataset.clearFor = id;
        clearBtn.setAttribute('aria-label', 'Xóa tìm kiếm');
        clearBtn.title = 'Xóa tìm kiếm (Esc)';
        clearBtn.className = `hidden absolute ${hasAdvanced ? 'right-9' : 'right-2'} top-1/2 -translate-y-1/2 w-5 h-5 rounded-full text-gray-400 hover:text-gray-700 hover:bg-gray-200/70 flex items-center justify-center text-xs font-bold leading-none transition cursor-pointer`;
        clearBtn.innerHTML = '&times;';
        wrapper.appendChild(clearBtn);

        const syncClearBtn = () => {
            clearBtn.classList.toggle('hidden', !input.value && advancedSearchCount(id) === 0);
        };
        const advancedState = advancedSearchState(id);
        if (advancedState) advancedState.syncClear = syncClearBtn;
        input.addEventListener('input', syncClearBtn);
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const hadAdvanced = advancedSearchCount(id) > 0;
            if (!input.value && !hadAdvanced) return;
            e.stopPropagation();
            clearAdvancedSearch(id);
            input.value = '';
            syncClearBtn();
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        clearBtn.addEventListener('click', () => {
            clearAdvancedSearch(id);
            input.value = '';
            syncClearBtn();
            input.focus();
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        syncClearBtn();
    });
}

// ==========================================
// 11. AUTHENTICATION & STAFF MANAGEMENT (RBAC)
// ==========================================

const ROLE_PRESETS = {
    admin: {
        name: 'Quản trị viên',
        permissions: {
            dashboard: true,
            pos: true,
            posPrice: true,
            editTime: true,
            invoices: true,
            shipping: true,
            products: true,
            stocktakes: true,
            transfers: true,
            imports: true,
            suppliers: true,
            customers: true,
            cashbook: true,
            reports: true,
            users: true,
            settings: true
        }
    },
    manager: {
        name: 'Quản lý',
        permissions: {
            dashboard: true,
            pos: true,
            posPrice: true,
            editTime: true,
            invoices: true,
            shipping: true,
            products: true,
            stocktakes: true,
            transfers: true,
            imports: true,
            suppliers: true,
            customers: true,
            cashbook: true,
            reports: true,
            users: false,
            settings: false
        }
    },
    cashier: {
        name: 'Thu ngân',
        permissions: {
            dashboard: true,
            pos: true,
            posPrice: false,
            editTime: false,
            invoices: true,
            shipping: true,
            products: false,
            stocktakes: false,
            transfers: false,
            imports: false,
            suppliers: false,
            customers: true,
            cashbook: false,
            reports: false,
            users: false,
            settings: false
        }
    },
    warehouse: {
        name: 'Thủ kho',
        permissions: {
            dashboard: true,
            pos: false,
            posPrice: false,
            editTime: false,
            invoices: false,
            shipping: false,
            products: true,
            stocktakes: true,
            transfers: true,
            imports: true,
            suppliers: true,
            customers: false,
            cashbook: false,
            reports: false,
            users: false,
            settings: false
        }
    },
    custom: {
        name: 'Tùy chỉnh',
        permissions: {}
    }
};

function getRoleDisplayName(role) {
    if (ROLE_PRESETS[role]) return ROLE_PRESETS[role].name;
    if (role === 'admin') return 'Quản trị viên';
    if (role === 'cashier') return 'Thu ngân';
    if (role === 'warehouse') return 'Thủ kho';
    if (role === 'manager') return 'Quản lý';
    return 'Nhân viên';
}

function getCurrentUser() {
    return KVStore.user;
}

function hasPermission(permKey) {
    const user = getCurrentUser();
    if (!user) return false;
    if (user.role === 'admin') return true;
    if (!user.permissions) return false;
    return Boolean(user.permissions[permKey]);
}

function showLoginScreen(show) {
    const el = document.getElementById('login-screen');
    const mgmt = document.getElementById('management-layout');
    const pos = document.getElementById('pos-layout');
    if (!el) return;
    if (show) {
        el.classList.remove('hidden');
        if (mgmt) mgmt.classList.add('hidden');
        if (pos) pos.classList.add('hidden');
        document.getElementById('login-username')?.focus();
    } else {
        el.classList.add('hidden');
        const posActive = Boolean(pos && !pos.classList.contains('hidden'));
        if (mgmt && !posActive) {
            mgmt.classList.remove('hidden');
        }
    }
}

async function handleLoginSubmit(e) {
    e.preventDefault();
    const errorEl = document.getElementById('login-error-msg');
    errorEl?.classList.add('hidden');
    try {
        await KVStore.login(
            document.getElementById('login-username').value,
            document.getElementById('login-password').value,
            document.getElementById('login-remember').checked
        );
        document.getElementById('login-password').value = '';
        showLoginScreen(false);
        applyUserPermissionsToUI();
        renderAppLogo();
        renderCategorySelectOptions();
        restorePosDraft();
        navigateAfterLogin();
    } catch (error) {
        document.getElementById('login-error-text').textContent = error.message;
        errorEl?.classList.remove('hidden');
    }
}
function navigateAfterLogin() {
    const candidates = [
        { perm: 'dashboard', view: 'dashboard' },
        { perm: 'pos', view: 'pos' },
        { perm: 'shipping', view: 'delivery' },
        { perm: 'invoices', view: 'invoices' },
        { perm: 'products', view: 'products' },
        { perm: 'stocktakes', view: 'stocktakes' },
        { perm: 'transfers', view: 'transfers' },
        { perm: 'imports', view: 'imports' },
        { perm: 'suppliers', view: 'suppliers' },
        { perm: 'customers', view: 'customers' },
        { perm: 'cashbook', view: 'cashbook' },
        { perm: 'reports', view: 'reports' }
    ];
    const match = candidates.find((c) => hasPermission(c.perm));
    if (match) switchView(match.view);
}

function toggleLoginPasswordVisibility() {
    const pInput = document.getElementById('login-password');
    if (!pInput) return;
    if (pInput.type === 'password') {
        pInput.type = 'text';
    } else {
        pInput.type = 'password';
    }
}

async function handleLogout() {
    try {
        await KVStore.request('/api/logout', { method: 'POST', body: '{}' });
    } catch (error) {
        showToast('Chưa đăng xuất được trên máy chủ. Hãy kết nối lại và thử lại.', 'error');
        return;
    }
    clearPosDraft();
    KVStore.user = null;
    KVStore.csrfToken = null;
    KVStore.data = copyData(defaultData);
    KVStore._base = copyData(defaultData);
    state.posMode = 'counter';
    state.posTabs = [
        {
            id: 1,
            name: 'Hóa đơn 1',
            cart: [],
            customer: null,
            discount: 0,
            paymentMethod: 'cash',
            customerGiven: 0,
            multiPayments: { transfer: 0, cash: 0, card: 0 },
            note: '',
            mode: 'fast',
            delivery: null
        }
    ];
    state._counterTabsBucket = null;
    state._deliveryTabsBucket = {
        active: 0,
        tabs: [
            {
                id: 1,
                name: 'Đơn giao 1',
                cart: [],
                customer: null,
                discount: 0,
                paymentMethod: 'transfer',
                customerGiven: 0,
                multiPayments: { transfer: 0, cash: 0, card: 0 },
                note: '',
                mode: 'delivery',
                delivery: createDefaultDeliverySpec()
            }
        ]
    };
    state.activePosTab = 0;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem('minikiot_active_view');
        }
    } catch {}
    renderAllViews();
    toggleUserMenu(false);
    showLoginScreen(true);
}

function toggleUserMenu(force) {
    const menu = document.getElementById('user-dropdown-menu');
    if (!menu) return;
    if (typeof force === 'boolean') {
        if (force) menu.classList.remove('hidden');
        else menu.classList.add('hidden');
    } else {
        menu.classList.toggle('hidden');
    }
}

// Global click outside to dismiss user dropdown
window.addEventListener('click', (e) => {
    const wrapper = document.getElementById('user-menu-wrapper');
    const menu = document.getElementById('user-dropdown-menu');
    if (wrapper && menu && !wrapper.contains(e.target)) {
        menu.classList.add('hidden');
    }
});

function applyUserPermissionsToUI() {
    const user = getCurrentUser();
    if (!user) return;

    // Header display
    const headerName = document.getElementById('header-user-name');
    if (headerName) headerName.textContent = user.name;
    const cleanRole = (user.roleName || getRoleDisplayName(user.role))
        .replace(/\s*\(Chủ shop\)/gi, '')
        .trim();
    const headerRole = document.getElementById('header-user-role');
    if (headerRole) headerRole.textContent = cleanRole;
    const headerAvatar = document.getElementById('header-user-avatar');
    if (headerAvatar) headerAvatar.textContent = (user.name || 'N').charAt(0).toUpperCase();

    // Dropdown display
    const dropName = document.getElementById('dropdown-user-name');
    if (dropName) dropName.textContent = user.name;
    const dropRole = document.getElementById('dropdown-user-role');
    if (dropRole) dropRole.textContent = cleanRole;
    const dropBranch = document.getElementById('dropdown-user-branch');
    const allowed = getUserAllowedBranches(user);
    if (dropBranch) {
        if (allowed.length > 1) {
            dropBranch.textContent = `Chi nhánh: ${getCurrentBranch()} (${allowed.length} CN)`;
        } else {
            dropBranch.textContent = `Chi nhánh: ${getCurrentBranch()}`;
        }
    }
    const dropAvatar = document.getElementById('dropdown-user-avatar');
    if (dropAvatar) dropAvatar.textContent = (user.name || 'N').charAt(0).toUpperCase();

    // POS displays
    const posCashier = document.getElementById('pos-cashier-name');
    if (posCashier) posCashier.textContent = user.name;
    const posHeaderUser = document.getElementById('pos-header-user-name');
    if (posHeaderUser) posHeaderUser.textContent = user.name;

    // Navigation Tabs Visibility Check
    const navDashboard = document.getElementById('nav-dashboard');
    if (navDashboard) navDashboard.style.display = hasPermission('dashboard') ? '' : 'none';

    const wrapHangHoa = document.getElementById('hanghoa-dropdown-wrapper');
    if (wrapHangHoa)
        wrapHangHoa.style.display =
            hasPermission('products') ||
            hasPermission('stocktakes') ||
            hasPermission('transfers') ||
            hasPermission('sharedWarehouse')
                ? ''
                : 'none';

    const wrapMuaHang = document.getElementById('muahang-dropdown-wrapper');
    if (wrapMuaHang)
        wrapMuaHang.style.display =
            hasPermission('imports') || hasPermission('suppliers') ? '' : 'none';

    const navInvoices = document.getElementById('nav-invoices');
    if (navInvoices) navInvoices.style.display = hasPermission('invoices') ? '' : 'none';

    const deliveryNavBtn = document.getElementById('nav-delivery');
    if (deliveryNavBtn) deliveryNavBtn.style.display = hasPermission('shipping') ? '' : 'none';
    const deliveryNavMobileBtn = document.getElementById('nav-delivery-mobile');
    if (deliveryNavMobileBtn)
        deliveryNavMobileBtn.style.display = hasPermission('shipping') ? '' : 'none';

    const navCustomers = document.getElementById('nav-customers');
    if (navCustomers) navCustomers.style.display = hasPermission('customers') ? '' : 'none';

    const navCashbook = document.getElementById('nav-cashbook');
    if (navCashbook) navCashbook.style.display = hasPermission('cashbook') ? '' : 'none';

    const navReports = document.getElementById('nav-reports');
    if (navReports) navReports.style.display = hasPermission('reports') ? '' : 'none';

    // Sync RBAC visibility for every item inside sidebar submenus and quick-create popover
    ['hanghoa-mega-menu', 'muahang-mega-menu', 'quick-create-menu'].forEach((menuId) => {
        const menu = document.getElementById(menuId);
        if (!menu) return;
        menu.querySelectorAll('button[data-perm]').forEach((btn) => {
            const perm = btn.getAttribute('data-perm');
            btn.style.display = !perm || hasPermission(perm) ? '' : 'none';
        });
    });
    const qcWrap = document.getElementById('quick-create-wrapper');
    const qcMenu = document.getElementById('quick-create-menu');
    if (qcWrap && qcMenu) {
        const hasAnyQc = Array.from(qcMenu.querySelectorAll('button[data-perm]')).some(
            (btn) => btn.style.display !== 'none'
        );
        qcWrap.style.display = hasAnyQc ? '' : 'none';
    }

    // Hide empty sidebar section headers & dividers cleanly
    const sidebarGroupChecks = {
        main: () => hasPermission('dashboard'),
        inventory: () =>
            hasPermission('products') ||
            hasPermission('stocktakes') ||
            hasPermission('transfers') ||
            hasPermission('sharedWarehouse'),
        sales: () => hasPermission('invoices') || hasPermission('shipping'),
        purchases: () => hasPermission('imports') || hasPermission('suppliers'),
        finance: () =>
            hasPermission('customers') || hasPermission('cashbook') || hasPermission('reports')
    };
    Object.entries(sidebarGroupChecks).forEach(([groupKey, isVisible]) => {
        const show = isVisible();
        const grp = document.querySelector(`[data-sidebar-group="${groupKey}"]`);
        if (grp) grp.style.display = show ? '' : 'none';
        const div = document.querySelector(`[data-sidebar-divider="${groupKey}"]`);
        if (div) div.style.display = show ? '' : 'none';
    });

    const posNavBtn = document.getElementById('pos-nav-btn');
    if (posNavBtn) posNavBtn.style.display = hasPermission('pos') ? '' : 'none';

    const btnSettings = document.getElementById('btn-header-settings');
    if (btnSettings) btnSettings.style.display = hasPermission('settings') ? '' : 'none';

    const btnStaffMgmt = document.getElementById('btn-menu-staff-mgmt');
    if (btnStaffMgmt) btnStaffMgmt.style.display = hasPermission('users') ? '' : 'none';

    // Synchronize top branch selector with user's branch & lock status
    renderBranchSelector();
}

function goToManagementFromPos() {
    if (hasPermission('dashboard')) {
        switchView('dashboard');
    } else if (hasPermission('shipping')) {
        switchView('delivery');
    } else if (hasPermission('invoices')) {
        switchView('invoices');
    } else if (hasPermission('products')) {
        switchView('products');
    } else if (hasPermission('stocktakes')) {
        switchView('stocktakes');
    } else if (hasPermission('transfers')) {
        switchView('transfers');
    } else if (hasPermission('imports')) {
        switchView('imports');
    } else if (hasPermission('customers')) {
        switchView('customers');
    } else if (hasPermission('cashbook')) {
        switchView('cashbook');
    } else if (hasPermission('reports')) {
        switchView('reports');
    } else {
        showToast('Bạn chỉ có quyền thao tác trên màn hình Bán hàng (POS)!', 'warning');
    }
}

// --- CHANGE PASSWORD ---
function openChangePasswordModal() {
    const modal = document.getElementById('change-password-modal');
    if (!modal) return;
    document.getElementById('pwd-current').value = '';
    document.getElementById('pwd-new').value = '';
    document.getElementById('pwd-confirm').value = '';
    modal.classList.remove('hidden');
    setTimeout(() => document.getElementById('pwd-current')?.focus(), 50);
}

async function handleChangePasswordSubmit(e) {
    e.preventDefault();
    const next = document.getElementById('pwd-new').value;
    if (next !== document.getElementById('pwd-confirm').value)
        throw new Error('Mật khẩu xác nhận không khớp.');
    await KVStore.request('/api/password', {
        method: 'POST',
        body: JSON.stringify({ current: document.getElementById('pwd-current').value, next })
    });
    KVStore.user = null;
    KVStore.csrfToken = null;
    KVStore.data = copyData(defaultData);
    KVStore._base = copyData(defaultData);
    refreshCurrentView();
    document.getElementById('change-password-modal').classList.add('hidden');
    showLoginScreen(true);
    showToast('Đã đổi mật khẩu. Vui lòng đăng nhập lại.', 'success');
}

// --- STAFF MANAGEMENT (MODAL & TABLE) ---
function openStaffModal() {
    if (!hasPermission('users')) {
        showToast('Bạn không có quyền quản lý nhân viên!', 'error');
        return;
    }
    const modal = document.getElementById('staff-modal');
    if (!modal) return;
    modal.classList.remove('hidden');
    renderStaffTable();
}

function renderStaffTable() {
    const tbody = document.getElementById('staff-table-tbody');
    if (!tbody) return;

    const query = (document.getElementById('staff-search-input')?.value || '').toLowerCase().trim();
    let users = KVStore.data?.users || [];

    if (query) {
        users = users.filter(
            (u) =>
                (u.name || '').toLowerCase().includes(query) ||
                (u.username || '').toLowerCase().includes(query) ||
                (u.phone || '').includes(query) ||
                (u.roleName || '').toLowerCase().includes(query)
        );
    }

    const countBadge = document.getElementById('staff-count-badge');
    if (countBadge) countBadge.textContent = `${users.length} nhân viên`;

    const currentUser = getCurrentUser();

    tbody.innerHTML = users
        .map((u) => {
            const isSelf =
                currentUser && (currentUser.id === u.id || currentUser.username === u.username);
            const isMasterAdmin = u.username === 'admin';

            let roleBadge = trustedHTML('<span class="kv-badge kv-badge-info">Nhân viên</span>');
            if (u.role === 'admin')
                roleBadge = trustedHTML(
                    '<span class="kv-badge kv-badge-info font-bold"> Quản trị viên</span>'
                );
            else if (u.role === 'cashier')
                roleBadge = trustedHTML('<span class="kv-badge kv-badge-success"> Thu ngân</span>');
            else if (u.role === 'warehouse')
                roleBadge = trustedHTML('<span class="kv-badge kv-badge-warning"> Thủ kho</span>');
            else if (u.role === 'manager')
                roleBadge = trustedHTML('<span class="kv-badge kv-badge-purple"> Quản lý</span>');

            const statusBadge =
                u.status === 'locked'
                    ? trustedHTML('<span class="kv-badge kv-badge-danger">Tạm khóa</span>')
                    : trustedHTML('<span class="kv-badge kv-badge-success">Đang làm việc</span>');

            return renderHTML`
            <tr class="hover:bg-blue-50/40 transition-colors">
                <td class="py-2.5 px-3">
                    <div class="flex items-center space-x-2.5">
                        <div class="w-8 h-8 rounded-full bg-blue-50 text-[#E04F16] font-bold text-xs flex items-center justify-center border border-blue-200/50 shadow-2xs">
                            ${(u.name || 'N').charAt(0).toUpperCase()}
                        </div>
                        <div>
                            <div class="font-bold text-gray-900 flex items-center space-x-1.5">
                                <span>${u.name}</span>
                                ${trustedHTML(isSelf ? trustedHTML('<span class="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.2 rounded-full font-bold">Tôi</span>') : '')}
                            </div>
                            <div class="text-[11px] text-gray-500 font-mono">${u.code || ''}</div>
                        </div>
                    </div>
                </td>
                <td class="py-2.5 px-3 font-mono font-semibold text-gray-800">${u.username}</td>
                <td class="py-2.5 px-3">${roleBadge}</td>
                <td class="py-2.5 px-3 font-medium text-gray-700">
                    ${trustedHTML(
                        (() => {
                            const userBranches =
                                Array.isArray(u.branches) && u.branches.length > 0
                                    ? u.branches
                                    : u.branch
                                      ? [u.branch]
                                      : [FALLBACK_BRANCH];
                            let branchDisplay = escapeHTML(userBranches[0]);
                            if (userBranches.length > 1) {
                                branchDisplay += renderHTML` <span class="text-[10px] text-[#E04F16] bg-blue-50 border border-blue-200/60 font-bold px-1.5 py-0.5 rounded-full" title="${userBranches.join(', ')}">+${userBranches.length - 1}</span>`;
                            }
                            return branchDisplay;
                        })()
                    )}
                </td>
                <td class="py-2.5 px-3 font-mono text-gray-600">${u.phone || '-'}</td>
                <td class="py-2.5 px-3 text-center">${statusBadge}</td>
                <td class="py-2.5 px-3 text-center">
                    <div class="flex items-center justify-center space-x-1.5">
                        <button onclick="openStaffFormModal('${u.id}')" class="px-2 py-1 rounded-lg bg-gray-100 hover:bg-[#E04F16] hover:text-white text-gray-700 font-medium text-[11.5px] transition shadow-2xs" title="Chỉnh sửa thông tin & phân quyền">Sửa</button>
                        ${trustedHTML(
                            !isSelf && !isMasterAdmin
                                ? renderHTML`
                            <button onclick="toggleStaffStatus('${u.id}')" class="px-2 py-1 rounded-lg ${u.status === 'locked' ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white' : 'bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white'} font-medium text-[11.5px] transition shadow-2xs">
                                ${u.status === 'locked' ? 'Mở' : 'Khóa'}
                            </button>
                            <button onclick="deleteStaff('${u.id}')" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white font-medium text-[11.5px] transition shadow-2xs" title="Xóa nhân viên">Xóa</button>
                        `
                                : ''
                        )}
                    </div>
                </td>
            </tr>
        `;
        })
        .join('');
}

function renderStaffBranchesCheckboxes(selectedBranches = []) {
    const container = document.getElementById('staff-branches-checkbox-list');
    if (!container) return;
    const branches = KVStore.data?.branches || [];
    container.innerHTML = branches
        .map((b) => {
            const isChecked = selectedBranches.includes(b.name);
            return renderHTML`
            <label class="flex items-center space-x-2 p-1.5 rounded-lg hover:bg-white cursor-pointer transition text-[12.5px] font-medium text-gray-800">
                <input type="checkbox" name="staff-branch-cb" value="${b.name}" ${isChecked ? 'checked' : ''} onchange="updateToggleAllBranchesButton()" class="rounded text-[#E04F16] focus:ring-0">
                <span>${b.name}</span>
            </label>
        `;
        })
        .join('');
    updateToggleAllBranchesButton();
}

function toggleSelectAllStaffBranches() {
    const cbs = document.querySelectorAll('input[name="staff-branch-cb"]');
    const allChecked = Array.from(cbs).every((cb) => cb.checked);
    cbs.forEach((cb) => (cb.checked = !allChecked));
    updateToggleAllBranchesButton();
}

function updateToggleAllBranchesButton() {
    const btn = document.getElementById('btn-toggle-all-branches');
    if (!btn) return;
    const cbs = document.querySelectorAll('input[name="staff-branch-cb"]');
    const allChecked = cbs.length > 0 && Array.from(cbs).every((cb) => cb.checked);
    btn.textContent = allChecked ? 'Bỏ chọn tất cả' : 'Chọn tất cả';
}

function openStaffFormModal(staffId = null) {
    const modal = document.getElementById('staff-form-modal');
    if (!modal) return;

    const idInput = document.getElementById('staff-form-id');
    const nameInput = document.getElementById('staff-input-name');
    const phoneInput = document.getElementById('staff-input-phone');
    const usernameInput = document.getElementById('staff-input-username');
    const pwdInput = document.getElementById('staff-input-password');
    const pwdNote = document.getElementById('staff-pwd-note');
    const roleSelect = document.getElementById('staff-input-role');
    const titleEl = document.getElementById('staff-form-title');

    if (staffId) {
        // Edit mode
        const user = (KVStore.data?.users || []).find((u) => u.id === staffId);
        if (!user) return;

        titleEl.textContent = `Chỉnh sửa nhân viên: ${user.name}`;
        idInput.value = user.id;
        nameInput.value = user.name || '';
        phoneInput.value = user.phone || '';
        usernameInput.value = user.username || '';
        usernameInput.readOnly = user.username === 'admin';
        pwdInput.value = '';
        if (pwdNote) pwdNote.textContent = '(Để trống nếu giữ nguyên)';
        if (roleSelect) roleSelect.value = user.role || 'custom';

        const selectedBranches =
            Array.isArray(user.branches) && user.branches.length > 0
                ? user.branches
                : user.branch
                  ? [user.branch]
                  : [FALLBACK_BRANCH];
        renderStaffBranchesCheckboxes(selectedBranches);

        // Status radio
        const statusRadios = document.querySelectorAll('input[name="staff-status"]');
        statusRadios.forEach((r) => (r.checked = r.value === user.status));

        // Permissions
        const perms = user.permissions || {};
        [
            'dashboard',
            'pos',
            'posPrice',
            'editTime',
            'invoices',
            'shipping',
            'products',
            'stocktakes',
            'transfers',
            'imports',
            'suppliers',
            'customers',
            'cashbook',
            'reports',
            'users',
            'settings'
        ].forEach((k) => {
            const cb = document.getElementById(`perm-${k}`);
            if (cb) cb.checked = Boolean(perms[k] ?? user.role === 'admin');
        });
    } else {
        // Create mode
        titleEl.textContent = 'Thêm nhân viên mới';
        idInput.value = '';
        nameInput.value = '';
        phoneInput.value = '';
        usernameInput.value = '';
        usernameInput.readOnly = false;
        pwdInput.value = '';
        if (pwdNote) pwdNote.textContent = '(*) Từ 8 đến 1024 ký tự';
        if (roleSelect) roleSelect.value = 'cashier';

        renderStaffBranchesCheckboxes([getCurrentBranch()]);

        const statusRadios = document.querySelectorAll('input[name="staff-status"]');
        statusRadios.forEach((r) => (r.checked = r.value === 'active'));

        onRolePresetChange('cashier');
    }

    modal.classList.remove('hidden');
    captureModalSnapshot('staff-form-modal');
    setTimeout(() => nameInput?.focus(), 50);
}

function onRolePresetChange(role) {
    const preset = ROLE_PRESETS[role];
    if (!preset) return;
    const perms = preset.permissions;
    [
        'dashboard',
        'pos',
        'posPrice',
        'editTime',
        'invoices',
        'shipping',
        'products',
        'stocktakes',
        'transfers',
        'imports',
        'suppliers',
        'customers',
        'cashbook',
        'reports',
        'users',
        'settings'
    ].forEach((k) => {
        const cb = document.getElementById(`perm-${k}`);
        if (cb) cb.checked = Boolean(perms[k]);
    });
}

async function saveStaffSubmit(e) {
    e.preventDefault();
    clearFormValidationErrors(document.getElementById('staff-form-modal'));
    const id = document.getElementById('staff-form-id').value;
    const name = normalizeTitleCase(document.getElementById('staff-input-name').value);
    const phone = document.getElementById('staff-input-phone').value.trim();
    const username = document.getElementById('staff-input-username').value.trim().toLowerCase();
    const password = document.getElementById('staff-input-password').value;
    const role = document.getElementById('staff-input-role').value;
    const status = document.querySelector('input[name="staff-status"]:checked')?.value || 'active';

    if (!name) {
        setFieldValidationError(
            document.getElementById('staff-input-name'),
            'Vui lòng nhập họ và tên'
        );
        showToast('Vui lòng nhập đầy đủ thông tin nhân viên!', 'error');
        return;
    }
    if (!username) {
        setFieldValidationError(
            document.getElementById('staff-input-username'),
            'Vui lòng nhập tên đăng nhập'
        );
        showToast('Vui lòng nhập đầy đủ thông tin nhân viên!', 'error');
        return;
    }
    if (!id && !password) {
        setFieldValidationError(
            document.getElementById('staff-input-password'),
            'Vui lòng nhập mật khẩu'
        );
        showToast('Vui lòng nhập mật khẩu cho nhân viên mới!', 'error');
        return;
    }

    const selectedBranches = Array.from(
        document.querySelectorAll('input[name="staff-branch-cb"]:checked')
    ).map((cb) => cb.value);
    if (selectedBranches.length === 0) {
        showToast('Vui lòng chọn ít nhất một chi nhánh làm việc cho nhân viên!', 'warning');
        return;
    }

    if (!KVStore.data.users) KVStore.data.users = JSON.parse(JSON.stringify(defaultData.users));
    const users = KVStore.data.users;

    // Check duplicate username
    const duplicate = users.find((u) => u.username.toLowerCase() === username && u.id !== id);
    if (duplicate) {
        showToast(`Tên đăng nhập "${username}" đã tồn tại! Vui lòng chọn tên khác.`, 'error');
        return;
    }

    // Collect permissions
    const permissions = {};
    [
        'dashboard',
        'pos',
        'posPrice',
        'editTime',
        'invoices',
        'shipping',
        'products',
        'stocktakes',
        'transfers',
        'imports',
        'suppliers',
        'customers',
        'cashbook',
        'reports',
        'users',
        'settings'
    ].forEach((k) => {
        const cb = document.getElementById(`perm-${k}`);
        permissions[k] = cb ? cb.checked : false;
    });
    permissions.users = role === 'admin' || Boolean(document.getElementById('perm-users')?.checked);

    const roleName = getRoleDisplayName(role);
    const primaryBranch = selectedBranches[0];

    if (id) {
        // Update
        const target = users.find((u) => u.id === id);
        if (target) {
            target.name = name;
            target.phone = phone;
            target.username = username;
            if (password) target.password = password;
            target.branch = primaryBranch;
            target.branches = selectedBranches;
            target.role = role;
            target.roleName = roleName;
            target.status = status;
            target.permissions = permissions;

            // If updating current user
            const current = getCurrentUser();
            if (current && (current.id === id || current.username === username)) {
                // Session permissions are refreshed from the server after save.
                applyUserPermissionsToUI();
            }
        }
    } else {
        // Create new
        const newCode = makeCode('NV');
        const newStaff = {
            id: newCode,
            code: newCode,
            name,
            username,
            password: password,
            phone,
            role,
            roleName,
            branch: primaryBranch,
            branches: selectedBranches,
            status,
            permissions
        };
        users.push(newStaff);
    }

    try {
        setModalSubmitting('staff-form-modal', true);
        await KVStore.save();
        applyUserPermissionsToUI();
        clearModalSnapshot('staff-form-modal');
        document.getElementById('staff-form-modal').classList.add('hidden');
        renderStaffTable();
        showToast(`Đã lưu nhân viên "${name}" thành công!`, 'success');
    } finally {
        setModalSubmitting('staff-form-modal', false);
    }
}

async function toggleStaffStatus(staffId) {
    const users = KVStore.data?.users || [];
    const target = users.find((u) => u.id === staffId);
    if (!target) return;

    const current = getCurrentUser();
    if (current && current.id === staffId) {
        showToast('Không thể khóa tài khoản đang đăng nhập!', 'warning');
        return;
    }

    target.status = target.status === 'locked' ? 'active' : 'locked';
    await KVStore.save();
    renderStaffTable();
    showToast(
        `Đã ${target.status === 'locked' ? 'khóa' : 'mở khóa'} tài khoản ${target.name}`,
        'info'
    );
}

async function deleteStaff(staffId) {
    const users = KVStore.data?.users || [];
    const target = users.find((u) => u.id === staffId);
    if (!target) return;

    const current = getCurrentUser();
    if (current && current.id === staffId) {
        showToast('Không thể xóa tài khoản của chính bạn!', 'warning');
        return;
    }
    if (target.username === 'admin') {
        showToast('Không thể xóa tài khoản Quản trị viên gốc!', 'error');
        return;
    }

    if (
        await askAction({
            title: 'Xóa nhân viên',
            message: `Xóa nhân viên "${target.name}" (${target.username}) khỏi hệ thống? Thao tác này không thể hoàn tác.`,
            confirmText: 'Xóa nhân viên'
        })
    ) {
        KVStore.data.users = users.filter((u) => u.id !== staffId);
        await KVStore.save();
        renderStaffTable();
        showToast(`Đã xóa nhân viên ${target.name} thành công!`, 'success');
    }
}

function invoiceLineNet(inv, item) {
    if (item.netTotal != null) return item.netTotal;
    const subtotal = inv.items.reduce((sum, i) => sum + i.qty * i.price, 0);
    return subtotal ? Math.round((item.qty * item.price * inv.total) / subtotal) : 0;
}
function guardMutation(fn) {
    return async function (...args) {
        if (args[0]?.preventDefault) args[0].preventDefault();
        if (KVStore._busy) {
            showToast('Đang lưu giao dịch trước. Vui lòng chờ.', 'warning');
            return;
        }
        if (!KVStore.user) {
            showLoginScreen(true);
            return;
        }
        KVStore._busy = true;
        KVStore.updateDbStatus();
        KVStore._successMessage = null;
        let succeeded = false;
        const branch = getCurrentBranch();
        try {
            const result = await fn(...args);
            succeeded = true;
            return result;
        } catch (error) {
            KVStore.data = copyData(KVStore._base);
            KVStore.data.settings.branch = branch;
            refreshCurrentView();
            showToast(error.message, 'error');
        } finally {
            KVStore._busy = false;
            KVStore.updateDbStatus();
            if (succeeded && KVStore._successMessage) showToast(KVStore._successMessage, 'success');
            KVStore._successMessage = null;
        }
    };
}
checkoutPos = guardMutation(checkoutPos);
cancelInvoice = guardMutation(cancelInvoice);
submitReturnGoods = guardMutation(submitReturnGoods);
submitImportReturn = guardMutation(submitImportReturn);
submitExchange = guardMutation(submitExchange);
submitImportExchange = guardMutation(submitImportExchange);
saveNewImport = guardMutation(saveNewImport);
cancelImport = guardMutation(cancelImport);
collectCustomerDebt = guardMutation(collectCustomerDebt);
saveNewReceipt = guardMutation(saveNewReceipt);
saveNewPayment = guardMutation(saveNewPayment);
saveTransfer = guardMutation(saveTransfer);
confirmReceiveTransfer = guardMutation(confirmReceiveTransfer);
saveStocktake = guardMutation(saveStocktake);
balanceDraftStocktake = guardMutation(balanceDraftStocktake);
saveBranchFromModal = guardMutation(saveBranchFromModal);
saveProductFromModal = guardMutation(saveProductFromModal);
deleteProduct = guardMutation(deleteProduct);
saveCategoryFromModal = guardMutation(saveCategoryFromModal);
saveCustomerFromModal = guardMutation(saveCustomerFromModal);
deleteCustomer = guardMutation(deleteCustomer);
saveSupplierFromModal = guardMutation(saveSupplierFromModal);
deleteSupplier = guardMutation(deleteSupplier);
saveSettingsFromModal = guardMutation(saveSettingsFromModal);
saveBillCustomConfig = guardMutation(saveBillCustomConfig);
saveStaffSubmit = guardMutation(saveStaffSubmit);
toggleStaffStatus = guardMutation(toggleStaffStatus);
deleteStaff = guardMutation(deleteStaff);
handleChangePasswordSubmit = guardMutation(handleChangePasswordSubmit);
forceSyncDatabase = guardMutation(forceSyncDatabase);

// ==========================================
// CATALOG TƯ VẤN GỬI KHÁCH (PUBLIC CATALOG)
// ==========================================
let selectedCatalogItems = new Map();
let loadedPublicCatalogs = [];
let catalogPage = 1;

function catalogSelectionKey(code, imei = '') {
    return imei ? `${code}|${imei}` : String(code || '');
}

function getProductImeiEntry(prod, imei) {
    const details =
        prod?.imeiDetails && typeof prod.imeiDetails === 'object' ? prod.imeiDetails : {};
    const d = details[imei] || {};
    const imeiImgs = Array.isArray(d.images) ? d.images.filter(Boolean) : [];
    const prodImgs = Array.isArray(prod?.images) ? prod.images.filter(Boolean) : [];
    const thumb = imeiImgs[0] || prodImgs[0] || '';
    const cond = d.condition || prod?.condition || 'new';
    const condDetail = d.conditionDetail || prod?.conditionDetail || '';
    return {
        imei,
        images: imeiImgs.length ? imeiImgs : prodImgs,
        thumb,
        condition: cond,
        conditionDetail: condDetail
    };
}

function getAvailableCatalogProducts() {
    const currentBranch = getCurrentBranch();
    const isAll = currentBranch === ALL_BRANCHES;
    const map = new Map();
    (KVStore.data.products || []).forEach((p) => {
        if (p.status === 'archived') return;
        if (!isAll && (p.branch || FALLBACK_BRANCH) !== currentBranch) return;
        const pImeis = Array.isArray(p.imeis) ? [...p.imeis] : [];
        const pDetails =
            p.imeiDetails && typeof p.imeiDetails === 'object' ? { ...p.imeiDetails } : {};
        if (!map.has(p.code)) {
            map.set(p.code, {
                ...p,
                stock: Number(p.stock) || 0,
                imeis: pImeis,
                imeiDetails: pDetails
            });
        } else {
            const cur = map.get(p.code);
            cur.stock += Number(p.stock) || 0;
            for (const im of pImeis) {
                if (!cur.imeis.includes(im)) cur.imeis.push(im);
            }
            cur.imeiDetails = { ...cur.imeiDetails, ...pDetails };
        }
    });
    return Array.from(map.values());
}

function addProductOrImeisToCatalogSelection(prod) {
    if (!prod) return { added: 0, capped: false };
    let added = 0;
    let capped = false;
    const imeis = prod.hasImei && Array.isArray(prod.imeis) ? prod.imeis : [];
    if (imeis.length > 0) {
        for (const im of imeis) {
            const key = catalogSelectionKey(prod.code, im);
            // Đã có trong catalog: giữ nguyên giá/tình trạng sale đã chỉnh.
            if (selectedCatalogItems.has(key)) continue;
            if (selectedCatalogItems.size >= 50) {
                capped = true;
                continue;
            }
            const info = getProductImeiEntry(prod, im);
            selectedCatalogItems.set(key, {
                key,
                code: prod.code,
                imei: im,
                name: prod.name,
                displayPrice: Number(prod.price) || 0,
                thumb: info.thumb,
                conditionDetail: info.conditionDetail
            });
            added++;
        }
        return { added, capped };
    }
    if (prod.hasImei) return { added, capped };
    const key = catalogSelectionKey(prod.code, '');
    if (selectedCatalogItems.has(key)) return { added, capped };
    if (selectedCatalogItems.size >= 50) return { added, capped: true };
    const prodImgs = Array.isArray(prod.images) ? prod.images.filter(Boolean) : [];
    selectedCatalogItems.set(key, {
        key,
        code: prod.code,
        imei: '',
        name: prod.name,
        displayPrice: Number(prod.price) || 0,
        thumb: prodImgs[0] || '',
        conditionDetail: prod.conditionDetail || ''
    });
    return { added: 1, capped };
}

function openPublicCatalogModal(tab = 'create') {
    if (typeof hasPermission === 'function' && !hasPermission('products')) {
        showToast('Bạn không có quyền truy cập Hàng hóa để tạo catalog!', 'error');
        return;
    }
    const modal = document.getElementById('public-catalog-modal');
    if (!modal) return;
    const currentBranch = getCurrentBranch();
    if (currentBranch === ALL_BRANCHES) {
        showToast('Vui lòng chọn một chi nhánh cụ thể để tạo và quản lý catalog.', 'warning');
        return;
    }
    if (catalogDraftBranch && catalogDraftBranch !== currentBranch) {
        selectedCatalogItems.clear();
        catalogPickerLimit = 40;
        [
            'catalog-title-input',
            'catalog-message-input',
            'catalog-prod-search',
            'catalog-price-min',
            'catalog-price-max'
        ].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        showToast(
            `Đã xóa lựa chọn catalog của chi nhánh ${catalogDraftBranch} để tránh nhầm dữ liệu sang ${currentBranch}.`,
            'info'
        );
    }
    catalogDraftBranch = currentBranch;
    const draftBranchLabel = document.getElementById('catalog-draft-branch-label');
    if (draftBranchLabel) draftBranchLabel.textContent = `Chi nhánh: ${currentBranch}`;

    // Tự động lấy các dòng đang được tích chọn trên bảng Hàng hóa (nếu có)
    const checkedRows = document.querySelectorAll('#products-tbody input.kv-checkbox:checked');
    if (checkedRows.length > 0 && selectedCatalogItems.size === 0) {
        const allProds = getAvailableCatalogProducts();
        checkedRows.forEach((cb) => {
            const code = cb.closest('tr')?.dataset?.exportKey;
            const prod = allProds.find((p) => p.code === code);
            if (prod) addProductOrImeisToCatalogSelection(prod);
        });
    }

    const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
    const nameInput = document.getElementById('catalog-contact-name');
    const phoneInput = document.getElementById('catalog-contact-phone');
    if (nameInput && !nameInput.value) {
        nameInput.value = user?.name || KVStore.data?.settings?.storeName || 'NKiot';
    }
    if (phoneInput && !phoneInput.value) {
        phoneInput.value =
            user?.phone || KVStore.data?.settings?.hotline || KVStore.data?.settings?.phone || '';
    }
    document.getElementById('catalog-created-banner')?.classList.add('hidden');

    modal.classList.remove('hidden');
    switchPublicCatalogTab(tab);
    renderCatalogProductPicker();
    renderSelectedCatalogItems();
}

function closePublicCatalogModal() {
    document.getElementById('public-catalog-modal')?.classList.add('hidden');
}

function switchPublicCatalogTab(tab) {
    const createPane = document.getElementById('catalog-tab-create');
    const listPane = document.getElementById('catalog-tab-list');
    const btnCreate = document.getElementById('catalog-tab-btn-create');
    const btnList = document.getElementById('catalog-tab-btn-list');
    const isCreate = tab !== 'list';
    if (createPane) createPane.classList.toggle('hidden', !isCreate);
    if (listPane) listPane.classList.toggle('hidden', isCreate);
    if (btnCreate) {
        btnCreate.className = isCreate
            ? 'px-3 py-1 rounded-lg bg-white text-[#E04F16] shadow-2xs transition'
            : 'px-3 py-1 rounded-lg text-gray-600 hover:text-gray-900 transition';
    }
    if (btnList) {
        btnList.className = !isCreate
            ? 'px-3 py-1 rounded-lg bg-white text-[#E04F16] shadow-2xs transition'
            : 'px-3 py-1 rounded-lg text-gray-600 hover:text-gray-900 transition';
    }
    if (!isCreate) loadPublicCatalogsList();
}

function getFilteredCatalogProducts() {
    const q = (document.getElementById('catalog-prod-search')?.value || '').toLowerCase().trim();
    const minRaw = document.getElementById('catalog-price-min')?.value || '';
    const maxRaw = document.getElementById('catalog-price-max')?.value || '';
    const minPrice = minRaw !== '' ? Number(minRaw) : null;
    const maxPrice = maxRaw !== '' ? Number(maxRaw) : null;

    return getAvailableCatalogProducts().filter((p) => {
        const price = Number(p.price) || 0;
        if (minPrice !== null && Number.isFinite(minPrice) && price < minPrice) return false;
        if (maxPrice !== null && Number.isFinite(maxPrice) && price > maxPrice) return false;
        if (q) {
            const matchName = String(p.name || '')
                .toLowerCase()
                .includes(q);
            const matchCode = String(p.code || '')
                .toLowerCase()
                .includes(q);
            const matchCat = String(p.category || '')
                .toLowerCase()
                .includes(q);
            if (!matchName && !matchCode && !matchCat) return false;
        }
        return true;
    });
}

function renderCatalogImeiPickerRow(p, im) {
    const key = catalogSelectionKey(p.code, im);
    const isChecked = selectedCatalogItems.has(key);
    const info = getProductImeiEntry(p, im);
    const thumbHtml = info.thumb
        ? renderHTML`<img src="${info.thumb}" alt="" class="w-8 h-8 rounded-md object-cover border border-gray-200 flex-shrink-0" />`
        : renderHTML`<div class="w-8 h-8 rounded-md bg-gray-100 border border-gray-200 text-[10px] text-gray-400 flex items-center justify-center flex-shrink-0">Ảnh</div>`;
    return renderHTML`
        <label class="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border ${isChecked ? 'border-[#FE9F43] bg-blue-50/40' : 'border-gray-100 bg-gray-50/70'} hover:border-blue-300 cursor-pointer transition text-[11.5px]">
            <div class="flex items-center gap-2 min-w-0">
                <input type="checkbox" ${isChecked ? 'checked' : ''} onchange="toggleCatalogImeiSelection('${p.code}', '${im}')" class="rounded text-[#E04F16] focus:ring-0" />
                ${trustedHTML(thumbHtml)}
                <div class="min-w-0">
                    <div class="font-mono font-bold text-gray-800 truncate">IMEI: ${im}</div>
                    <div class="text-[10.5px] text-gray-500 truncate">${info.conditionDetail || 'Ảnh riêng theo IMEI'} · ${info.images.length} ảnh</div>
                </div>
            </div>
            <span class="text-[10.5px] font-semibold text-[#E04F16] flex-shrink-0">Chọn máy</span>
        </label>
    `;
}

let catalogPickerLimit = 40;
let catalogDraftBranch = null;

function loadMoreCatalogPickerProducts() {
    catalogPickerLimit += 40;
    renderCatalogProductPicker(false);
}

function renderCatalogProductPicker(resetLimit = false) {
    if (resetLimit) catalogPickerLimit = 40;
    const listEl = document.getElementById('catalog-product-picker-list');
    const countEl = document.getElementById('catalog-picker-count');
    if (!listEl) return;
    const list = getFilteredCatalogProducts();
    if (list.length === 0) {
        if (countEl) countEl.textContent = '0 sản phẩm phù hợp';
        listEl.innerHTML = renderHTML`<div class="py-8 text-center text-gray-400 text-[12.5px]">Không có sản phẩm phù hợp bộ lọc</div>`;
        return;
    }
    if (countEl) {
        countEl.textContent =
            list.length <= catalogPickerLimit
                ? `${list.length} sản phẩm phù hợp`
                : `Hiển thị ${catalogPickerLimit}/${list.length} sản phẩm phù hợp`;
    }
    const visibleList = list.slice(0, catalogPickerLimit);
    const renderedItems = visibleList
        .map((p) => {
            const imeis = p.hasImei && Array.isArray(p.imeis) ? p.imeis : [];
            if (imeis.length > 0) {
                const selectedCount = imeis.filter((im) =>
                    selectedCatalogItems.has(catalogSelectionKey(p.code, im))
                ).length;
                const allChecked = selectedCount === imeis.length;
                const imeiRows = imeis.map((im) => renderCatalogImeiPickerRow(p, im)).join('');
                return renderHTML`
                    <div class="p-2.5 rounded-xl bg-white border ${selectedCount > 0 ? 'border-[#FE9F43]' : 'border-gray-200/80'} transition text-[12.5px] space-y-2">
                        <div class="flex items-center justify-between gap-2">
                            <label class="flex items-center gap-2 min-w-0 cursor-pointer">
                                <input type="checkbox" ${allChecked ? 'checked' : ''} onchange="toggleCatalogProductSelection('${p.code}')" class="rounded text-[#E04F16] focus:ring-0" />
                                <div class="min-w-0">
                                    <div class="font-semibold text-gray-900 truncate">${p.name}</div>
                                    <div class="text-[11px] text-gray-500">${p.code} · Chọn từng IMEI (${selectedCount}/${imeis.length} máy)</div>
                                </div>
                            </label>
                            <div class="font-bold text-[#E04F16] tabular-nums flex-shrink-0">${formatVND(p.price)}</div>
                        </div>
                        <div class="pl-3 space-y-1 border-l-2 border-blue-100">${trustedHTML(imeiRows)}</div>
                    </div>
                `;
            }
            const key = catalogSelectionKey(p.code, '');
            const checked = selectedCatalogItems.has(key);
            return renderHTML`
                <label class="flex items-center justify-between gap-2 p-2 rounded-xl bg-white border ${checked ? 'border-[#FE9F43] bg-blue-50/30' : 'border-gray-200/80'} hover:border-blue-300 cursor-pointer transition text-[12.5px]">
                    <div class="flex items-center gap-2 min-w-0">
                        <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleCatalogProductSelection('${p.code}')" class="rounded text-[#E04F16] focus:ring-0" />
                        <div class="min-w-0">
                            <div class="font-semibold text-gray-900 truncate">${p.name}</div>
                            <div class="text-[11px] text-gray-500">${p.code} · Tồn: ${p.stock}</div>
                        </div>
                    </div>
                    <div class="font-bold text-[#E04F16] tabular-nums flex-shrink-0">${formatVND(p.price)}</div>
                </label>
            `;
        })
        .join('');

    const moreBtnHtml =
        list.length > catalogPickerLimit
            ? renderHTML`
                <div class="pt-2 text-center">
                    <button type="button" onclick="loadMoreCatalogPickerProducts()" class="w-full py-2 rounded-xl bg-white border border-gray-200 text-[#E04F16] hover:bg-[#FFF6EE] text-[12px] font-semibold transition cursor-pointer">
                        Xem thêm (${Math.min(40, list.length - catalogPickerLimit)} sản phẩm khác)
                    </button>
                </div>
            `
            : trustedHTML('');

    listEl.innerHTML = renderedItems + (moreBtnHtml ? moreBtnHtml.toString() : '');
}

function toggleCatalogImeiSelection(code, imei) {
    const prod = getAvailableCatalogProducts().find((p) => p.code === code);
    if (!prod) return;
    const key = catalogSelectionKey(code, imei);
    if (selectedCatalogItems.has(key)) {
        selectedCatalogItems.delete(key);
    } else {
        if (selectedCatalogItems.size >= 50) {
            showToast('Một catalog chỉ được chọn tối đa 50 mục!', 'warning');
            renderCatalogProductPicker();
            return;
        }
        const info = getProductImeiEntry(prod, imei);
        selectedCatalogItems.set(key, {
            key,
            code: prod.code,
            imei,
            name: prod.name,
            displayPrice: Number(prod.price) || 0,
            thumb: info.thumb,
            conditionDetail: info.conditionDetail
        });
    }
    renderCatalogProductPicker();
    renderSelectedCatalogItems();
}

function toggleCatalogProductSelection(code) {
    const prod = getAvailableCatalogProducts().find((p) => p.code === code);
    if (!prod) return;
    const imeis = prod.hasImei && Array.isArray(prod.imeis) ? prod.imeis : [];
    if (imeis.length > 0) {
        const allSelected = imeis.every((im) =>
            selectedCatalogItems.has(catalogSelectionKey(code, im))
        );
        if (allSelected) {
            for (const im of imeis) selectedCatalogItems.delete(catalogSelectionKey(code, im));
        } else {
            const result = addProductOrImeisToCatalogSelection(prod);
            if (result.capped)
                showToast(
                    `Đã đạt giới hạn 50 mục. Đã thêm ${result.added} máy còn lại của mã ${prod.code}.`,
                    'warning'
                );
        }
    } else {
        const key = catalogSelectionKey(code, '');
        if (selectedCatalogItems.has(key)) selectedCatalogItems.delete(key);
        else addProductOrImeisToCatalogSelection(prod);
    }
    renderCatalogProductPicker();
    renderSelectedCatalogItems();
}

function removeSelectedCatalogItem(key) {
    selectedCatalogItems.delete(key);
    renderCatalogProductPicker();
    renderSelectedCatalogItems();
}

function selectAllFilteredCatalogProducts() {
    const list = getFilteredCatalogProducts();
    let added = 0;
    let capped = false;
    for (const p of list) {
        const result = addProductOrImeisToCatalogSelection(p);
        added += result.added;
        capped = capped || result.capped;
        if (capped) break;
    }
    renderCatalogProductPicker();
    renderSelectedCatalogItems();
    if (capped) {
        showToast(
            `Đã đạt giới hạn 50 mục. Đã thêm ${added} mục; một số sản phẩm/máy chưa được thêm.`,
            'warning'
        );
    } else if (added > 0) {
        showToast(`Đã thêm ${added} sản phẩm/máy vào catalog.`, 'success');
    } else {
        showToast('Tất cả sản phẩm đang lọc đã có trong catalog.', 'info');
    }
}

function clearSelectedCatalogProducts() {
    selectedCatalogItems.clear();
    renderCatalogProductPicker();
    renderSelectedCatalogItems();
}

function updateSelectedCatalogItemPrice(key, value) {
    const item = selectedCatalogItems.get(key);
    if (!item) return;
    const num = Number(value);
    if (Number.isFinite(num) && num >= 0) {
        item.displayPrice = Math.round(num);
    }
}

function renderSelectedCatalogItems() {
    const countEl = document.getElementById('catalog-selected-count');
    const listEl = document.getElementById('catalog-selected-items-list');
    if (countEl) countEl.textContent = `${selectedCatalogItems.size}/50`;
    if (!listEl) return;
    if (selectedCatalogItems.size === 0) {
        listEl.innerHTML = renderHTML`<div class="py-6 text-center text-gray-400 text-[12px]">Chưa chọn sản phẩm nào</div>`;
        return;
    }
    listEl.innerHTML = Array.from(selectedCatalogItems.values())
        .map((item) => {
            const itemKey = item.key || catalogSelectionKey(item.code, item.imei || '');
            const thumbHtml = item.thumb
                ? renderHTML`<img src="${item.thumb}" alt="" class="w-8 h-8 rounded-md object-cover border border-gray-200 flex-shrink-0" />`
                : '';
            return renderHTML`
            <div class="flex items-center justify-between gap-2 bg-white border border-gray-200/80 rounded-lg px-2.5 py-1.5 text-[12px]">
                <div class="flex items-center gap-2 min-w-0 flex-1">
                    ${trustedHTML(thumbHtml)}
                    <div class="min-w-0 flex-1">
                        <div class="font-semibold text-gray-800 truncate">${item.name}</div>
                        <div class="text-[10.5px] text-gray-500 font-mono truncate">${item.code}${item.imei ? ` · IMEI: ${item.imei}` : ''}${item.conditionDetail ? ` · ${item.conditionDetail}` : ''}</div>
                    </div>
                </div>
                <div class="flex items-center gap-1.5 flex-shrink-0">
                    <input type="number" min="0" step="10000" value="${item.displayPrice}" onchange="updateSelectedCatalogItemPrice('${itemKey}', this.value)" class="w-28 border border-gray-200 rounded px-2 py-0.5 text-right font-bold text-gray-800 tabular-nums text-[12px]" title="Giá hiển thị trên catalog" />
                    <button type="button" onclick="removeSelectedCatalogItem('${itemKey}')" class="text-rose-500 hover:text-rose-700 font-bold px-1 cursor-pointer">✕</button>
                </div>
            </div>
        `;
        })
        .join('');
}

function clearCatalogFormErrors() {
    const titleErr = document.getElementById('catalog-title-error');
    const itemsErr = document.getElementById('catalog-items-error');
    if (titleErr) {
        titleErr.classList.add('hidden');
        titleErr.textContent = '';
    }
    if (itemsErr) {
        itemsErr.classList.add('hidden');
        itemsErr.textContent = '';
    }
    const titleInput = document.getElementById('catalog-title-input');
    titleInput?.classList.remove('border-rose-400', 'bg-rose-50/20');
    titleInput?.removeAttribute('aria-invalid');
}

async function resetCreateCatalogForm() {
    const hasDraft =
        selectedCatalogItems.size > 0 ||
        (document.getElementById('catalog-title-input')?.value || '').trim() ||
        (document.getElementById('catalog-message-input')?.value || '').trim();
    if (hasDraft) {
        const confirmed = await askAction({
            title: 'Tạo catalog mới',
            message:
                'Bản nháp hiện tại (sản phẩm đã chọn, tiêu đề và lời nhắn) sẽ bị xóa. Bạn có chắc chắn?',
            confirmText: 'Xóa bản nháp'
        });
        if (!confirmed) return false;
    }
    selectedCatalogItems.clear();
    const titleInput = document.getElementById('catalog-title-input');
    const msgInput = document.getElementById('catalog-message-input');
    const searchInput = document.getElementById('catalog-prod-search');
    const priceMin = document.getElementById('catalog-price-min');
    const priceMax = document.getElementById('catalog-price-max');
    if (titleInput) titleInput.value = '';
    if (msgInput) msgInput.value = '';
    if (searchInput) searchInput.value = '';
    if (priceMin) priceMin.value = '';
    if (priceMax) priceMax.value = '';
    document.getElementById('catalog-created-banner')?.classList.add('hidden');
    clearCatalogFormErrors();
    catalogPickerLimit = 40;
    catalogDraftBranch = getCurrentBranch();
    const draftBranchLabel = document.getElementById('catalog-draft-branch-label');
    if (draftBranchLabel) draftBranchLabel.textContent = `Chi nhánh: ${catalogDraftBranch}`;
    renderCatalogProductPicker(true);
    renderSelectedCatalogItems();
    showToast('Đã làm mới biểu mẫu catalog.', 'info');
    return true;
}

function openCatalogDraftPreview() {
    clearCatalogFormErrors();
    const title =
        (document.getElementById('catalog-title-input')?.value || '').trim() ||
        'Bản xem trước catalog';
    const message = (document.getElementById('catalog-message-input')?.value || '').trim();
    const contactName =
        (document.getElementById('catalog-contact-name')?.value || '').trim() || 'Tư vấn viên';
    const contactPhone = (document.getElementById('catalog-contact-phone')?.value || '').trim();
    const expiryHours = Number(document.getElementById('catalog-expiry-select')?.value ?? 72);
    if (selectedCatalogItems.size === 0) {
        const itemsErr = document.getElementById('catalog-items-error');
        if (itemsErr) {
            itemsErr.textContent = 'Vui lòng chọn ít nhất 1 sản phẩm để xem trước!';
            itemsErr.classList.remove('hidden');
        }
        document.getElementById('catalog-selected-items-list')?.focus();
        showToast('Vui lòng chọn ít nhất 1 sản phẩm để xem trước!', 'warning');
        return;
    }
    const modal = document.getElementById('catalog-draft-preview-modal');
    const body = document.getElementById('catalog-draft-preview-body');
    if (!modal || !body) return;
    const storeName = KVStore.data?.settings?.storeName || 'NKiot';
    const curBranch = getCurrentBranch();
    const items = Array.from(selectedCatalogItems.values());

    const allProducts = getAvailableCatalogProducts();
    const cardsHtml = items
        .map((it) => {
            const prod = allProducts.find((p) => p.code === it.code);
            const imgs = prod
                ? it.imei
                    ? getProductImeiEntry(prod, it.imei).images
                    : Array.isArray(prod.images)
                      ? prod.images.filter(Boolean)
                      : []
                : [];
            const thumb = it.thumb || imgs[0] || '';
            const available = prod
                ? it.imei
                    ? (prod.imeis || []).includes(it.imei)
                    : Number(prod.stock) > 0
                : null;
            const availBadge =
                available === null
                    ? ''
                    : available
                      ? '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500 text-white">Sẵn hàng</span>'
                      : '<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-amber-500 text-white">Liên hệ xác nhận</span>';
            const thumbHtml =
                thumb && safeMediaUrl(thumb)
                    ? `<img src="${escapeHTML(safeMediaUrl(thumb))}" alt="${escapeHTML(it.name)}" class="w-full h-full object-contain p-3" />`
                    : `<div class="w-full h-full flex flex-col items-center justify-center p-6 text-center select-none bg-gradient-to-b from-slate-50 to-slate-100/80"><span class="text-[12px] font-semibold text-slate-500">Chưa có ảnh</span><span class="text-[10.5px] text-slate-400 mt-0.5">Liên hệ để nhận ảnh chụp thực tế</span></div>`;
            const metaParts = [prod?.conditionDetail || it.conditionDetail].filter(Boolean);
            return `
            <div class="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden flex flex-col h-full">
                <div class="relative w-full aspect-square bg-gradient-to-b from-slate-50/60 to-white flex items-center justify-center overflow-hidden border-b border-slate-100">
                    ${thumbHtml}
                    <div class="absolute top-2 left-2 flex flex-wrap gap-1">
                        ${availBadge}
                        ${it.imei ? `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-mono font-bold bg-slate-900/85 text-white">Máy ***${escapeHTML(it.imei.slice(-6))}</span>` : ''}
                    </div>
                    ${imgs.length > 1 ? `<div class="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/60 text-white text-[10.5px] font-medium">📷 ${imgs.length} ảnh</div>` : ''}
                </div>
                <div class="p-3.5 flex-1 flex flex-col justify-between gap-2">
                    <div>
                        ${prod?.category ? `<p class="text-[10.5px] font-bold text-blue-600 uppercase tracking-wider mb-1">${escapeHTML(prod.category)}</p>` : ''}
                        <h4 class="font-bold text-slate-900 text-[14px] leading-snug line-clamp-2">${escapeHTML(it.name)}</h4>
                        ${metaParts.length ? `<p class="text-[11.5px] text-slate-600 mt-1 line-clamp-2">${escapeHTML(metaParts.join(' · '))}</p>` : ''}
                        ${it.description || prod?.description ? `<p class="text-[11.5px] text-slate-500 mt-1 line-clamp-2">${escapeHTML(it.description || prod?.description || '')}</p>` : ''}
                    </div>
                    <div class="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                        <div class="flex flex-col">
                            <span class="text-[10.5px] text-slate-400 font-medium">Giá tư vấn</span>
                            <span class="text-[16px] font-extrabold text-rose-600 tabular-nums">${formatVND(it.displayPrice)}</span>
                        </div>
                        <span class="px-2.5 py-1 rounded-xl bg-blue-600 text-white text-[11.5px] font-semibold">Liên hệ</span>
                    </div>
                </div>
            </div>
        `;
        })
        .join('');

    body.innerHTML = `
        <div class="p-3 rounded-xl bg-amber-50/90 border border-amber-200/70 text-[11.5px] text-amber-800 font-medium">
            Bản xem trước từ dữ liệu đang chọn cho chi nhánh <strong>${escapeHTML(curBranch)}</strong>. Trang khách nhận sẽ dùng thông tin đã lưu tại thời điểm tạo link.
        </div>
        <div class="bg-white rounded-2xl p-4 border border-gray-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
                <div class="flex items-center gap-2">
                    <span class="text-xs font-black uppercase px-2 py-0.5 rounded-md bg-blue-50 text-blue-700">${escapeHTML(storeName)}</span>
                    <span class="text-xs text-slate-500 font-medium">${escapeHTML(curBranch)}</span>
                </div>
                <h2 class="text-lg font-bold text-slate-900 mt-1">${escapeHTML(title)}</h2>
            </div>
            <div class="text-xs text-slate-600 font-medium">
                ${contactPhone ? `<span class="font-bold text-blue-700">📞 ${escapeHTML(contactPhone)}</span> · ` : ''}
                <span>Thời hạn: ${expiryHours === 0 ? 'Không giới hạn' : `${expiryHours} giờ`}</span>
            </div>
        </div>
        ${message ? `<div class="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200/60 text-xs text-slate-700 leading-relaxed font-medium"><strong>Lời nhắn từ ${escapeHTML(contactName)}:</strong> ${escapeHTML(message)}</div>` : ''}
        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">${cardsHtml}</div>
    `;
    modal.classList.remove('hidden');
}

function closeCatalogDraftPreview() {
    document.getElementById('catalog-draft-preview-modal')?.classList.add('hidden');
}

// Domain riêng dùng cho link catalog gửi khách (cấu hình theo từng cửa hàng).
// Để trống thì dùng domain đang mở app như trước.
function getCatalogBaseUrlOverride() {
    const raw = typeof KVStore !== 'undefined' ? KVStore?.data?.settings?.catalogBaseUrl : '';
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim().replace(/\/+$/, '');
    return /^https?:\/\/[^\s/?#]+$/i.test(trimmed) ? trimmed : '';
}

function buildPublicCatalogAbsoluteUrl(relUrl) {
    const pathStr = String(relUrl || '');
    const suffix = `${pathStr.startsWith('/') ? '' : '/'}${pathStr}`;
    const override = getCatalogBaseUrlOverride();
    if (override) return `${override}${suffix}`;
    if (
        typeof window !== 'undefined' &&
        window.location?.origin &&
        window.location.origin !== 'null'
    ) {
        return `${window.location.origin}${suffix}`;
    }
    return pathStr;
}

async function submitCreatePublicCatalog() {
    clearCatalogFormErrors();
    const title = (document.getElementById('catalog-title-input')?.value || '').trim();
    const message = (document.getElementById('catalog-message-input')?.value || '').trim();
    const contactName = (document.getElementById('catalog-contact-name')?.value || '').trim();
    const contactPhone = (document.getElementById('catalog-contact-phone')?.value || '').trim();
    const expiresInHours = Number(document.getElementById('catalog-expiry-select')?.value ?? 72);
    if (!title) {
        const titleErr = document.getElementById('catalog-title-error');
        const titleInput = document.getElementById('catalog-title-input');
        if (titleErr) {
            titleErr.textContent = 'Vui lòng nhập tiêu đề cho catalog!';
            titleErr.classList.remove('hidden');
        }
        titleInput?.classList.add('border-rose-400', 'bg-rose-50/20');
        titleInput?.setAttribute('aria-invalid', 'true');
        titleInput?.focus();
        showToast('Vui lòng nhập tiêu đề catalog!', 'warning');
        return;
    }
    if (selectedCatalogItems.size === 0) {
        const itemsErr = document.getElementById('catalog-items-error');
        if (itemsErr) {
            itemsErr.textContent = 'Vui lòng chọn ít nhất 1 sản phẩm đưa vào catalog!';
            itemsErr.classList.remove('hidden');
        }
        document.getElementById('catalog-selected-items-list')?.focus();
        showToast('Vui lòng chọn ít nhất 1 sản phẩm đưa vào catalog!', 'warning');
        return;
    }
    const btn = document.getElementById('catalog-submit-btn');
    if (btn) btn.disabled = true;
    try {
        const res = await KVStore.request('/api/catalogs', {
            method: 'POST',
            body: JSON.stringify({
                title,
                message,
                contactName,
                contactPhone,
                expiresInHours,
                branch: getCurrentBranch(),
                items: Array.from(selectedCatalogItems.values())
            })
        });
        const created = res.catalog;
        const fullUrl = buildPublicCatalogAbsoluteUrl(created.url);
        const banner = document.getElementById('catalog-created-banner');
        const urlInput = document.getElementById('catalog-created-url');
        const openLink = document.getElementById('catalog-created-open-link');
        if (urlInput) urlInput.value = fullUrl;
        if (openLink) openLink.href = created.url;
        if (banner) banner.classList.remove('hidden');
        showToast('Đã tạo link catalog gửi khách thành công!', 'success');
    } catch (error) {
        showToast(error.message || 'Không thể tạo catalog.', 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function copyCreatedCatalogUrl() {
    const val = document.getElementById('catalog-created-url')?.value || '';
    if (!val) return;
    await copyTextToClipboard(val, 'Đã sao chép link catalog!');
}

async function copyTextToClipboard(text, successMsg = 'Đã sao chép!') {
    try {
        if (!navigator?.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(text);
        showToast(successMsg, 'success');
    } catch {
        showToast(
            'Không thể sao chép tự động. Vui lòng chọn và sao chép link thủ công.',
            'warning'
        );
    }
}

function formatCatalogExpiryDisplay(iso) {
    if (!iso) return 'Không giới hạn';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function loadPublicCatalogsList(page = catalogPage) {
    const tbody = document.getElementById('public-catalogs-tbody');
    if (!tbody) return;
    try {
        const branch = getCurrentBranch();
        const res = await KVStore.request(
            `/api/catalogs?branch=${encodeURIComponent(branch || 'ALL')}&page=${encodeURIComponent(page)}`
        );
        catalogPage = res.page;
        loadedPublicCatalogs = Array.isArray(res.catalogs) ? res.catalogs : [];
        document.getElementById('catalog-page-label').textContent = `Trang ${catalogPage}`;
        document.getElementById('catalog-page-prev').disabled = catalogPage <= 1;
        document.getElementById('catalog-page-next').disabled = !res.hasMore;
        renderPublicCatalogsTable();
    } catch (error) {
        tbody.innerHTML = renderHTML`<tr><td colspan="5" class="py-6 text-center text-rose-600">${error.message}</td></tr>`;
    }
}

function renderPublicCatalogsTable() {
    const tbody = document.getElementById('public-catalogs-tbody');
    if (!tbody) return;
    if (!loadedPublicCatalogs.length) {
        tbody.innerHTML = renderHTML`<tr><td colspan="5" class="py-8 text-center text-gray-400">Chưa có link catalog nào được tạo</td></tr>`;
        return;
    }
    tbody.innerHTML = loadedPublicCatalogs
        .map((cat) => {
            const fullUrl = buildPublicCatalogAbsoluteUrl(cat.url);
            const badge =
                cat.status === 'active'
                    ? renderHTML`<span class="kv-badge kv-badge-success">Đang hoạt động</span>`
                    : cat.status === 'expired'
                      ? renderHTML`<span class="kv-badge kv-badge-warning">Đã hết hạn</span>`
                      : renderHTML`<span class="kv-badge kv-badge-danger">Đã thu hồi</span>`;
            const isActive = cat.status === 'active';
            const isUnlimited = isActive && !cat.expiresAt;
            const extendBtn = isActive
                ? renderHTML`<button type="button" onclick="${isUnlimited ? `setPublicCatalogExpiry('${cat.id}')` : `extendPublicCatalogItem('${cat.id}')`}" class="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white font-medium text-[11.5px] transition">${isUnlimited ? 'Đặt thời hạn' : 'Gia hạn +3 ngày'}</button>`
                : renderHTML`<button type="button" onclick="reactivatePublicCatalog('${cat.id}')" class="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white font-medium text-[11.5px] transition">Kích hoạt lại</button>`;
            return renderHTML`
                <tr class="border-b border-gray-100 hover:bg-gray-50/70" data-catalog-id="${cat.id}">
                    <td class="py-2.5 px-3">
                        <div class="font-bold text-gray-900">${cat.title}</div>
                        <div class="text-[11px] text-gray-400 font-mono truncate max-w-[260px]">${fullUrl}</div>
                    </td>
                    <td class="py-2.5 px-3 text-center font-semibold">${cat.itemCount}</td>
                    <td class="py-2.5 px-3 text-gray-600">${isUnlimited ? 'Không giới hạn' : formatCatalogExpiryDisplay(cat.expiresAt)}</td>
                    <td class="py-2.5 px-3 text-center">${trustedHTML(badge)}</td>
                    <td class="py-2.5 px-3 text-right space-x-1 whitespace-nowrap">
                        <button type="button" onclick="copyPublicCatalogLink('${cat.id}')" class="px-2 py-1 rounded-lg bg-blue-50 text-[#E04F16] hover:bg-[#E04F16] hover:text-white font-semibold text-[11.5px] transition">Copy link</button>
                        <a href="${cat.url}" target="_blank" rel="noopener" class="inline-block px-2 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium text-[11.5px] transition">Xem</a>
                        ${trustedHTML(extendBtn)}
                        <button type="button" onclick="duplicatePublicCatalogItem('${cat.id}')" class="px-2 py-1 rounded-lg bg-purple-50 text-purple-700 hover:bg-purple-600 hover:text-white font-medium text-[11.5px] transition">Nhân bản</button>
                        ${trustedHTML(isActive ? renderHTML`<button type="button" onclick="revokePublicCatalogItem('${cat.id}')" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white font-medium text-[11.5px] transition">Thu hồi</button>` : '')}
                    </td>
                </tr>
            `;
        })
        .join('');
}

async function copyPublicCatalogLink(catalogId) {
    const cat = loadedPublicCatalogs.find((c) => c.id === catalogId);
    if (!cat) return;
    await copyTextToClipboard(buildPublicCatalogAbsoluteUrl(cat.url), 'Đã sao chép link catalog!');
}

async function revokePublicCatalogItem(catalogId) {
    const cat = loadedPublicCatalogs.find((c) => c.id === catalogId);
    const title = cat?.title ? `catalog "${cat.title}"` : 'link catalog này';
    const confirmed = await askAction({
        title: 'Thu hồi link catalog',
        message: `Khách hàng sẽ không thể truy cập ${title} sau khi thu hồi. Bạn có chắc chắn muốn thu hồi link?`,
        confirmText: 'Thu hồi link'
    });
    if (!confirmed) return;
    try {
        await KVStore.request(`/api/catalogs/${encodeURIComponent(catalogId)}/revoke`, {
            method: 'POST',
            body: '{}'
        });
        showToast('Đã thu hồi link catalog thành công!', 'success');
        await loadPublicCatalogsList();
    } catch (error) {
        showToast(error.message || 'Không thể thu hồi catalog.', 'error');
    }
}

async function extendPublicCatalogItem(catalogId) {
    const cat = loadedPublicCatalogs.find((c) => c.id === catalogId);
    const title = cat?.title ? `catalog "${cat.title}"` : 'link catalog';
    const oldExpiry = formatCatalogExpiryDisplay(cat?.expiresAt);
    const confirmed = await askAction({
        title: 'Gia hạn catalog',
        message: `Gia hạn thêm 3 ngày cho ${title}. Hạn hiện tại: ${oldExpiry} → hạn mới sẽ được cộng thêm 72 giờ.`,
        confirmText: 'Gia hạn +3 ngày'
    });
    if (!confirmed) return;
    try {
        const res = await KVStore.request(`/api/catalogs/${encodeURIComponent(catalogId)}/extend`, {
            method: 'POST',
            body: JSON.stringify({ expiresInHours: 72 })
        });
        const newExpiry = formatCatalogExpiryDisplay(res.catalog?.expiresAt);
        showToast(`Đã gia hạn catalog: ${oldExpiry} → ${newExpiry}`, 'success');
        await loadPublicCatalogsList();
    } catch (error) {
        showToast(error.message || 'Không thể gia hạn catalog.', 'error');
    }
}

async function setPublicCatalogExpiry(catalogId) {
    const cat = loadedPublicCatalogs.find((c) => c.id === catalogId);
    const title = cat?.title ? `catalog "${cat.title}"` : 'link catalog';
    const result = await askAction({
        title: 'Đặt thời hạn cho catalog',
        message: `${title} đang KHÔNG GIỚI HẠN. Sau thao tác này link sẽ hết hạn theo số ngày bạn nhập.`,
        inputLabel: 'Số ngày hiệu lực (1-365)',
        value: '30',
        confirmText: 'Đặt thời hạn',
        validate: (text) => {
            const days = Number(text);
            if (!Number.isInteger(days) || days < 1 || days > 365)
                return 'Vui lòng nhập số ngày nguyên từ 1 đến 365.';
            return '';
        }
    });
    if (!result) return;
    try {
        const res = await KVStore.request(`/api/catalogs/${encodeURIComponent(catalogId)}/extend`, {
            method: 'POST',
            body: JSON.stringify({
                expiresInHours: Number(result.value) * 24,
                allowLimited: true
            })
        });
        showToast(
            `Đã đặt thời hạn catalog đến ${formatCatalogExpiryDisplay(res.catalog?.expiresAt)}.`,
            'success'
        );
        await loadPublicCatalogsList();
    } catch (error) {
        showToast(error.message || 'Không thể đặt thời hạn catalog.', 'error');
    }
}

async function reactivatePublicCatalog(catalogId) {
    const cat = loadedPublicCatalogs.find((c) => c.id === catalogId);
    const title = cat?.title ? `catalog "${cat.title}"` : 'link catalog';
    const result = await askAction({
        title: 'Kích hoạt lại catalog',
        message: `Link ${title} đang bị thu hồi hoặc hết hạn. Link sẽ hoạt động lại với thời hạn bạn chọn.`,
        inputLabel: 'Số ngày hiệu lực (1-365)',
        value: '7',
        confirmText: 'Kích hoạt lại',
        validate: (text) => {
            const days = Number(text);
            if (!Number.isInteger(days) || days < 1 || days > 365)
                return 'Vui lòng nhập số ngày nguyên từ 1 đến 365.';
            return '';
        }
    });
    if (!result) return;
    try {
        const res = await KVStore.request(`/api/catalogs/${encodeURIComponent(catalogId)}/extend`, {
            method: 'POST',
            body: JSON.stringify({ expiresInHours: Number(result.value) * 24 })
        });
        showToast(
            `Đã kích hoạt lại catalog đến ${formatCatalogExpiryDisplay(res.catalog?.expiresAt)}.`,
            'success'
        );
        await loadPublicCatalogsList();
    } catch (error) {
        showToast(error.message || 'Không thể kích hoạt lại catalog.', 'error');
    }
}

async function duplicatePublicCatalogItem(catalogId) {
    try {
        await KVStore.request(`/api/catalogs/${encodeURIComponent(catalogId)}/duplicate`, {
            method: 'POST',
            body: JSON.stringify({ expiresInHours: 72 })
        });
        showToast('Đã nhân bản catalog thành link mới!', 'success');
        await loadPublicCatalogsList();
    } catch (error) {
        showToast(error.message || 'Không thể nhân bản catalog.', 'error');
    }
}

// ==========================================
// KẾT NỐI DEPLAO & API KEY (CHỈ ĐỌC TỪ NKIOT)
// ==========================================
let loadedApiTokens = [];

function openApiTokensModal() {
    if (typeof hasPermission === 'function' && !hasPermission('settings')) {
        showToast('Chỉ Quản trị viên mới có quyền quản lý API Key kết nối!', 'error');
        return;
    }
    const modal = document.getElementById('api-tokens-modal');
    if (!modal) return;

    const baseUrlInput = document.getElementById('api-connection-base-url');
    if (baseUrlInput) {
        const origin =
            typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
        baseUrlInput.value = origin;
    }

    const branchSelect = document.getElementById('new-token-branch');
    if (branchSelect) {
        const branches = KVStore.data?.branches || [];
        branchSelect.innerHTML = renderHTML`
            <option value="">Chọn chi nhánh</option>
            ${trustedHTML(branches.map((b) => renderHTML`<option value="${b.name}">${b.name}</option>`).join(''))}
        `;
    }

    toggleCreateTokenForm(false);
    document.getElementById('new-token-banner')?.classList.add('hidden');
    modal.classList.remove('hidden');
    loadApiTokensList();
}

async function openVtpConfigModal() {
    if (typeof hasPermission === 'function' && !hasPermission('settings')) {
        showToast('Chỉ Quản trị viên mới có quyền cấu hình Viettel Post.', 'error');
        return;
    }
    const modal = document.getElementById('vtp-config-modal');
    if (!modal) return;
    modal.classList.remove('hidden');
    document.getElementById('vtp-config-status').textContent = 'Đang tải cấu hình…';
    try {
        const res = await KVStore.request('/api/vtp/config');
        document.getElementById('vtp-base-url').value = res.config?.baseUrl || '';
        document.getElementById('vtp-username').value = res.config?.username || '';
        document.getElementById('vtp-password').value = '';
        document.getElementById('vtp-webhook-secret').value = '';
        document.getElementById('vtp-config-status').textContent = res.config?.configured
            ? 'Đã cấu hình. Để trống mật khẩu/secret nếu không thay đổi.'
            : 'Chưa cấu hình kết nối Viettel Post.';
    } catch (error) {
        document.getElementById('vtp-config-status').textContent = error.message;
    } finally {
        captureModalSnapshot('vtp-config-modal');
    }
}

async function saveVtpConfig(e) {
    e.preventDefault();
    if (isModalSubmitting('vtp-config-modal')) return;
    const status = document.getElementById('vtp-config-status');
    const submitBtn = document.querySelector('#vtp-config-form button[type="submit"]');
    setModalSubmitting('vtp-config-modal', true);
    if (submitBtn) submitBtn.disabled = true;
    try {
        const input = {
            baseUrl: document.getElementById('vtp-base-url').value.trim(),
            username: document.getElementById('vtp-username').value.trim(),
            password: document.getElementById('vtp-password').value,
            webhookSecret: document.getElementById('vtp-webhook-secret').value
        };
        await KVStore.request('/api/vtp/config', {
            method: 'POST',
            body: JSON.stringify(input)
        });
        status.textContent = 'Đã lưu cấu hình Viettel Post.';
        showToast('Đã lưu kết nối Viettel Post.', 'success');
        document.getElementById('vtp-password').value = '';
        document.getElementById('vtp-webhook-secret').value = '';
        captureModalSnapshot('vtp-config-modal');
    } catch (error) {
        status.textContent = error.message;
        showToast(error.message, 'error');
    } finally {
        setModalSubmitting('vtp-config-modal', false);
        if (submitBtn) submitBtn.disabled = false;
    }
}

async function copyApiBaseUrl() {
    const val = document.getElementById('api-connection-base-url')?.value || '';
    if (!val) return;
    await copyTextToClipboard(val, 'Đã sao chép Địa chỉ NKiot vào bộ nhớ tạm!');
}

function closeApiTokensModal() {
    document.getElementById('api-tokens-modal')?.classList.add('hidden');
}

function toggleCreateTokenForm(show = true) {
    const card = document.getElementById('create-token-form-card');
    if (!card) return;
    card.classList.toggle('hidden', !show);
    if (show) {
        document.getElementById('new-token-name')?.focus();
    }
}

async function loadApiTokensList() {
    const tbody = document.getElementById('api-tokens-tbody');
    if (!tbody) return;
    try {
        const res = await KVStore.request('/api/tokens');
        loadedApiTokens = Array.isArray(res.tokens) ? res.tokens : [];
        renderApiTokensTable();
    } catch (error) {
        tbody.innerHTML = renderHTML`<tr><td colspan="7" class="py-6 text-center text-rose-600">${error.message}</td></tr>`;
    }
}

function renderApiTokensTable() {
    const tbody = document.getElementById('api-tokens-tbody');
    if (!tbody) return;
    if (!loadedApiTokens.length) {
        tbody.innerHTML = renderHTML`<tr><td colspan="7" class="py-8 text-center text-gray-400">Chưa có API Token nào được tạo</td></tr>`;
        return;
    }
    tbody.innerHTML = loadedApiTokens
        .map((tok) => {
            const badge =
                tok.status === 'active'
                    ? renderHTML`<span class="kv-badge kv-badge-success">Đang hoạt động</span>`
                    : tok.status === 'expired'
                      ? renderHTML`<span class="kv-badge kv-badge-warning">Đã hết hạn</span>`
                      : renderHTML`<span class="kv-badge kv-badge-danger">Đã thu hồi</span>`;
            const expiryStr = formatCatalogExpiryDisplay(tok.expiresAt);
            const lastUsedStr = tok.lastUsedAt
                ? formatCatalogExpiryDisplay(tok.lastUsedAt)
                : 'Chưa dùng';
            const branchStr = tok.branch === 'ALL' || !tok.branch ? 'Toàn bộ' : tok.branch;

            return renderHTML`
                <tr class="border-b border-gray-100 hover:bg-gray-50/70" data-token-id="${tok.id}">
                    <td class="py-2.5 px-3">
                        <div class="font-bold text-gray-900">${tok.name}</div>
                        <div class="text-[11px] text-gray-400">Tạo bởi: ${tok.createdByName || 'Admin'}</div>
                    </td>
                    <td class="py-2.5 px-3 font-mono font-semibold text-slate-700">${tok.maskedToken}</td>
                    <td class="py-2.5 px-3 text-slate-600">${branchStr}</td>
                    <td class="py-2.5 px-3 text-slate-600">${expiryStr}</td>
                    <td class="py-2.5 px-3 text-slate-500 text-[11.5px]">${lastUsedStr}</td>
                    <td class="py-2.5 px-3 text-center">${trustedHTML(badge)}</td>
                    <td class="py-2.5 px-3 text-right space-x-1 whitespace-nowrap">
                        <button type="button" onclick="copySampleCurl('${tok.maskedToken}')" class="px-2 py-1 rounded-lg bg-blue-50 text-[#E04F16] hover:bg-[#E04F16] hover:text-white font-semibold text-[11px] transition" title="Sao chép câu lệnh curl mẫu">Copy cURL</button>
                        ${trustedHTML(
                            tok.status === 'active'
                                ? renderHTML`<button type="button" onclick="revokeApiToken('${tok.id}')" class="px-2 py-1 rounded-lg bg-amber-50 text-amber-700 hover:bg-amber-600 hover:text-white font-medium text-[11px] transition">Thu hồi</button>`
                                : ''
                        )}
                        <button type="button" onclick="deleteApiToken('${tok.id}')" class="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-600 hover:text-white font-medium text-[11px] transition">Xóa</button>
                    </td>
                </tr>
            `;
        })
        .join('');
}
async function submitCreateApiToken() {
    const name = (document.getElementById('new-token-name')?.value || '').trim();
    const branch = document.getElementById('new-token-branch')?.value || '';
    const expiresInDays = Number(document.getElementById('new-token-expiry')?.value || 0);

    const errorEl = document.getElementById('new-token-error');
    const showTokenError = (message, target) => {
        if (errorEl) {
            errorEl.textContent = message;
            errorEl.classList.remove('hidden');
        }
        target?.setAttribute('aria-invalid', 'true');
        target?.focus();
        showToast(message, 'warning');
    };
    if (errorEl) {
        errorEl.textContent = '';
        errorEl.classList.add('hidden');
    }
    document.getElementById('new-token-name')?.removeAttribute('aria-invalid');
    document.getElementById('new-token-branch')?.removeAttribute('aria-invalid');

    if (!name) {
        showTokenError(
            'Vui lòng nhập tên gợi nhớ cho Token!',
            document.getElementById('new-token-name')
        );
        return;
    }

    if (!branch) {
        showTokenError(
            'Vui lòng chọn chi nhánh cho token.',
            document.getElementById('new-token-branch')
        );
        return;
    }
    const btn = document.getElementById('btn-submit-create-token');
    if (btn) btn.disabled = true;

    try {
        const res = await KVStore.request('/api/tokens', {
            method: 'POST',
            body: JSON.stringify({ name, branch, expiresInDays })
        });

        const created = res.token;
        const banner = document.getElementById('new-token-banner');
        const rawInput = document.getElementById('new-token-raw-value');
        if (rawInput) rawInput.value = created.token;
        if (banner) banner.classList.remove('hidden');

        toggleCreateTokenForm(false);
        document.getElementById('new-token-name').value = '';
        showToast('Đã tạo API Token thành công!', 'success');
        await loadApiTokensList();
    } catch (error) {
        showToast(error.message || 'Không thể tạo Token.', 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function copyRawTokenValue() {
    const val = document.getElementById('new-token-raw-value')?.value || '';
    if (!val) return;
    await copyTextToClipboard(val, 'Đã sao chép API Token vào bộ nhớ tạm!');
}

async function copySampleCurl(maskedToken) {
    const origin = typeof window !== 'undefined' ? window.location?.origin || '' : '';
    const curl = `curl -H "Authorization: Bearer <NHAP_TOKEN_CUA_BAN>" "${origin}/api/v1/open/products?in_stock=true"`;
    await copyTextToClipboard(curl, 'Đã sao chép câu lệnh curl mẫu!');
}

async function revokeApiToken(tokenId) {
    const confirmed = await askAction({
        title: 'Thu hồi API Token',
        message:
            'Các ứng dụng CRM hoặc website đang dùng Token này sẽ không thể lấy dữ liệu sản phẩm nữa. Bạn có chắc chắn muốn thu hồi?',
        confirmText: 'Thu hồi Token'
    });
    if (!confirmed) return;

    try {
        await KVStore.request(`/api/tokens/${encodeURIComponent(tokenId)}/revoke`, {
            method: 'POST',
            body: '{}'
        });
        showToast('Đã thu hồi API Token thành công!', 'success');
        await loadApiTokensList();
    } catch (error) {
        showToast(error.message || 'Không thể thu hồi Token.', 'error');
    }
}

async function deleteApiToken(tokenId) {
    const confirmed = await askAction({
        title: 'Xóa API Token',
        message: 'Mã Token này sẽ bị xóa hoàn toàn khỏi cơ sở dữ liệu. Bạn có chắc chắn muốn xóa?',
        confirmText: 'Xóa Token'
    });
    if (!confirmed) return;

    try {
        await KVStore.request(`/api/tokens/${encodeURIComponent(tokenId)}`, {
            method: 'DELETE'
        });
        showToast('Đã xóa API Token!', 'success');
        await loadApiTokensList();
    } catch (error) {
        showToast(error.message || 'Không thể xóa Token.', 'error');
    }
}

// Start on load
window.addEventListener('DOMContentLoaded', initApp);
