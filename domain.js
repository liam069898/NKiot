'use strict';
const { requirePermission, allowedBranches } = require('./security');
const { sharedDeviceDetails } = require('./media-validation');
const { cumulativeRefund, hasInvoiceAmounts, shipmentBlocksReturn } = require('./app-utils');
const { FALLBACK_BRANCH, RETAIL_CUSTOMER_CODE, generateCode } = require('./constants');
const fail = (message, status = 422) => {
    throw Object.assign(new Error(message), { status });
};
const amount = (value, name = 'Số tiền') => {
    if (!Number.isSafeInteger(value) || value < 0) fail(`${name} phải là số nguyên không âm.`);
    return value;
};
const quantity = (value) => {
    amount(value, 'Số lượng');
    if (!value) fail('Số lượng phải lớn hơn 0.');
    return value;
};
const code = (data, prefix) => generateCode(data, prefix);
const timestamp = () => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return {
        time: `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`,
        createdAt: d.toISOString()
    };
};
// Thời gian chứng từ (bán hàng, nhập hàng): mặc định là lúc lưu. Người có quyền `editTime`
// được nhập tay để ghi bù chứng từ của ca trước/hôm trước; không cho phép tương lai để
// tránh lệch báo cáo và đối soát quỹ.
const DOCUMENT_TIME_SKEW_MS = 60000;
function documentTime(input, user) {
    if (input?.time === undefined || input?.time === null || input?.time === '') return timestamp();
    requirePermission(user, 'editTime');
    const raw = typeof input.time === 'string' ? input.time.trim() : '';
    // Nhận cả giá trị của <input type="datetime-local"> và định dạng hiển thị DD/MM/YYYY HH:mm.
    const match =
        /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})$/.exec(raw) ||
        /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2})$/.exec(raw);
    const legacy = Boolean(match && raw.includes('/'));
    if (!match) fail('Thời gian chứng từ không hợp lệ. Dùng định dạng YYYY-MM-DDTHH:mm.');
    const year = Number(match[legacy ? 3 : 1]),
        month = Number(match[legacy ? 2 : 2]),
        day = Number(match[legacy ? 1 : 3]),
        hours = Number(match[4]),
        minutes = Number(match[5]);
    const date = new Date(year, month - 1, day, hours, minutes, 0, 0);
    if (
        date.getFullYear() !== year ||
        date.getMonth() !== month - 1 ||
        date.getDate() !== day ||
        date.getHours() !== hours ||
        date.getMinutes() !== minutes
    )
        fail('Thời gian chứng từ không tồn tại.');
    if (year < 2000) fail('Thời gian chứng từ quá cũ.');
    if (date.getTime() > Date.now() + DOCUMENT_TIME_SKEW_MS)
        fail('Thời gian chứng từ không được ở tương lai.');
    const pad = (n) => String(n).padStart(2, '0');
    return {
        time: `${pad(day)}/${pad(month)}/${year} ${pad(hours)}:${pad(minutes)}`,
        createdAt: date.toISOString()
    };
}
const branchOf = (record) => record.branch || FALLBACK_BRANCH;
function productHasHistory(data, product) {
    const branch = branchOf(product),
        hasCode = (doc) => (doc.items || []).some((item) => item.code === product.code);
    return (
        ['invoices', 'imports', 'returns', 'stocktakes'].some((table) =>
            (data[table] || []).some((doc) => branchOf(doc) === branch && hasCode(doc))
        ) ||
        (data.transfers || []).some(
            (doc) => (doc.fromBranch === branch || doc.toBranch === branch) && hasCode(doc)
        )
    );
}
function branch(data, user, name) {
    if (!allowedBranches(user, data).includes(name) || !data.branches.some((b) => b.name === name))
        fail('Chi nhánh không hợp lệ hoặc chưa được cấp quyền.', 403);
    return name;
}
function product(data, code, br) {
    const p = data.products.find((p) => p.code === code && branchOf(p) === br);
    if (!p) fail(`Không tìm thấy sản phẩm ${code} tại ${br}.`);
    return p;
}
function customerFor(data, inv) {
    if (inv.customerId) return data.customers.find((c) => c.id === inv.customerId);
    // An explicit null is a guest sale, even if the recipient is a known customer.
    if (Object.hasOwn(inv, 'customerId')) return null;
    if (!inv.phone || inv.phone === 'Tại quầy') return null;
    const matches = data.customers.filter(
        (c) => c.phone === inv.phone && c.code !== RETAIL_CUSTOMER_CODE
    );
    if (matches.length !== 1 && inv.total > inv.paid && !inv.cod)
        fail('Cần xác định khách hàng duy nhất cho hóa đơn cũ trước khi xử lý công nợ.');
    return matches.length === 1 ? matches[0] : null;
}
function paymentMethod(method) {
    if (!['cash', 'transfer', 'card'].includes(method))
        fail('Phương thức thanh toán không hợp lệ.');
    return method;
}
const methodLabel = (method) =>
    ({ cash: 'Tiền mặt', transfer: 'Chuyển khoản', card: 'Thẻ', multi: 'Nhiều hình thức' })[
        method
    ] || method;
function recordActivity(
    data,
    { id, type, title, action, val = '', branch = null, time = null, createdAt = null }
) {
    if (!data) return;
    if (!Array.isArray(data.recentActivities)) {
        data.recentActivities = [];
    }
    const ts = timestamp();
    const actId = id || `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    data.recentActivities.unshift({
        id: actId,
        type,
        title: title || 'Hệ thống',
        action: action || '',
        val: val !== '' && val != null ? String(val) : '',
        branch: branch || null,
        time: time || ts.time,
        createdAt: createdAt || ts.createdAt
    });
    if (data.recentActivities.length > 200) {
        data.recentActivities.length = 200;
    }
}

function voucher(
    data,
    {
        type,
        category,
        value,
        person,
        method,
        branch,
        invoiceId,
        customerId,
        supplierId,
        note,
        allocations,
        importId,
        importCode,
        time
    }
) {
    if (!value) return;
    amount(value);
    const id = code(data, type === 'thu' ? 'PT' : 'PC');
    data.cashbook.unshift({
        id,
        code: id,
        ...(time || timestamp()),
        type,
        category,
        amount: value,
        person,
        method: methodLabel(method),
        branch,
        invoiceId,
        customerId,
        supplierId,
        importId,
        importCode,
        note: note || '',
        allocations: allocations || []
    });
}
function takeStock(p, qty, selected) {
    amount(p.stock, 'Tồn kho');
    if (p.hasImei && (!Array.isArray(p.imeis) || p.imeis.length !== p.stock))
        fail(`Tồn và IMEI ${p.code} không khớp. Cần đối soát trước khi xuất.`);
    if (p.stock < qty) fail(`Không đủ tồn kho ${p.code} (còn ${p.stock}).`, 409);
    let imeis = [];
    if (p.hasImei) {
        imeis = selected || p.imeis.slice(0, qty);
        if (
            !Array.isArray(imeis) ||
            imeis.length !== qty ||
            new Set(imeis).size !== qty ||
            imeis.some((im) => !p.imeis.includes(im))
        )
            fail(`IMEI của ${p.code} không đủ hoặc không hợp lệ.`);
        p.imeis = p.imeis.filter((im) => !imeis.includes(im));
    }
    p.stock -= qty;
    return imeis;
}
function imeiSalePrice(product, serial) {
    const raw = product?.imeiDetails?.[serial]?.salePrice;
    return Number.isSafeInteger(raw) && raw >= 0 ? raw : amount(product?.price || 0, 'Giá bán');
}
function lineGrossTotal(item) {
    return Number.isSafeInteger(item?.total) && item.total >= 0
        ? item.total
        : amount((Number(item?.qty) || 0) * (Number(item?.price) || 0));
}
function restoreStock(data, p, qty, imeis = [], receivingTransferId = null) {
    if (p.hasImei) {
        if (
            !Array.isArray(imeis) ||
            imeis.length !== qty ||
            new Set(imeis).size !== qty ||
            !Array.isArray(p.imeis) ||
            p.imeis.length !== p.stock ||
            imeis.some(
                (im) =>
                    data.products.some((pr) => pr.imeis?.includes(im)) ||
                    data.transfers.some(
                        (t) =>
                            t.status === 'shipping' &&
                            t.id !== receivingTransferId &&
                            t.items.some((i) => i.imeis?.includes(im))
                    )
            )
        )
            fail(`Không thể khôi phục IMEI ${p.code}; cần đối soát serial của chứng từ gốc.`);
        p.imeis.push(...imeis);
    }
    p.stock = amount(p.stock + qty, 'Tồn kho');
}
// Integer arithmetic keeps VND allocations exact even when intermediate products are large.
function ratio(value, numerator, denominator, round = false) {
    const divisor = BigInt(quantity(denominator));
    const product = BigInt(amount(value)) * BigInt(amount(numerator));
    return amount(Number((product + (round ? divisor / 2n : 0n)) / divisor));
}
function averageCost(stock, cost, qty, price) {
    const totalQty = quantity(amount(stock) + quantity(qty));
    const value = BigInt(stock) * BigInt(amount(cost)) + BigInt(qty) * BigInt(amount(price));
    return amount(Number((value + BigInt(totalQty) / 2n) / BigInt(totalQty)));
}
// Allocate non-cash first so that any change comes from cash. Use one ordered
// tender for both goods and shipping, never the first payment as a fee proxy.
function orderedTender(payments) {
    const nonCash = [],
        cash = [];
    for (const p of payments) {
        if (!p || typeof p !== 'object') continue;
        const method = paymentMethod(p.method);
        const value = amount(p.amount ?? p.value ?? 0);
        if (value) (method === 'cash' ? cash : nonCash).push({ method, amount: value });
    }
    return [...nonCash, ...cash];
}
function sale(data, user, input, options = {}) {
    requirePermission(user, options.permission || 'pos');
    const cod = options.cod === true || input.cod === true;
    const exchange = options.exchange === true;
    // `deferDebt`: người gọi (đổi hàng) tự chốt công nợ sau khi đã trừ phần cấn/hủy.
    const deferDebt = options.deferDebt === true;
    const channel = options.channel || (cod ? 'delivery' : 'counter');
    const br = branch(data, user, input.branch);
    if (!Array.isArray(input.items) || !input.items.length) fail('Giỏ hàng trống.');
    const seen = new Set();
    const items = input.items.map((row) => {
        if (seen.has(row.code)) fail('Sản phẩm trùng trong giỏ.');
        seen.add(row.code);
        const p = product(data, row.code, br);
        if (row.expectedPrice !== undefined && row.expectedPrice !== p.price)
            fail('Giá bán đã thay đổi. Hãy cập nhật sản phẩm trong giỏ.', 409);
        if (p.status !== 'active') fail('Sản phẩm đã ngừng kinh doanh.');
        const qty = quantity(row.qty),
            hasCustomPrice = row.salePrice !== undefined && !p.hasImei && row.salePrice !== p.price,
            price = hasCustomPrice ? amount(row.salePrice) : amount(p.price),
            costPrice = amount(p.costPrice),
            selectedImeis = p.hasImei
                ? Array.isArray(row.imeis)
                    ? row.imeis
                    : p.imeis.slice(0, qty)
                : [];
        if (hasCustomPrice || (p.hasImei && row.salePrice !== undefined))
            requirePermission(user, 'posPrice');
        if (p.hasImei && selectedImeis.length !== qty)
            fail(`IMEI của ${p.code} không đủ hoặc không hợp lệ.`);
        const imeiPrices = {};
        if (p.hasImei) {
            for (const serial of selectedImeis) {
                const storedPrice = imeiSalePrice(p, serial);
                if (
                    row.expectedImeiPrices?.[serial] !== undefined &&
                    row.expectedImeiPrices[serial] !== storedPrice
                ) {
                    fail(
                        `Giá IMEI ${serial} đã đổi. Cập nhật dữ liệu và kiểm tra lại giỏ hàng.`,
                        409
                    );
                }
                const override = row.imeiPrices?.[serial] ?? row.salePrice;
                if (override !== undefined) {
                    if (amount(override, 'Giá bán IMEI') !== storedPrice)
                        requirePermission(user, 'posPrice');
                    imeiPrices[serial] = amount(override, 'Giá bán IMEI');
                } else {
                    imeiPrices[serial] = storedPrice;
                }
                if (!imeiPrices[serial]) fail(`Cần đặt giá bán lớn hơn 0 cho IMEI ${serial}.`);
            }
        }
        const itemTotal = p.hasImei
            ? amount(selectedImeis.reduce((sum, serial) => sum + imeiPrices[serial], 0))
            : amount(price * qty);
        return {
            code: p.code,
            productId: p.id,
            name: p.name,
            qty,
            price: p.hasImei && selectedImeis.length ? Math.round(itemTotal / qty) : price,
            costPrice,
            total: itemTotal,
            hasImei: !!p.hasImei,
            imeis: takeStock(p, qty, selectedImeis),
            ...(p.hasImei && selectedImeis.length ? { imeiPrices } : {}),
            note: typeof row.note === 'string' ? row.note.trim() : ''
        };
    });
    const subtotal = amount(items.reduce((s, i) => s + i.total, 0)),
        discount = amount(input.discount ?? 0);
    if (discount > subtotal) fail('Giảm giá vượt tổng tiền hàng.');
    const total = subtotal - discount;
    let allocated = 0,
        cumulative = 0;
    items.forEach((item, index) => {
        cumulative += item.total;
        const target =
            index === items.length - 1
                ? discount
                : subtotal
                  ? ratio(discount, cumulative, subtotal)
                  : 0;
        item.discount = target - allocated;
        allocated = target;
        item.netTotal = item.total - item.discount;
    });
    const cust = input.customerId ? data.customers.find((c) => c.id === input.customerId) : null;
    if (input.customerId && !cust) fail('Khách hàng không tồn tại.');
    const retail = !cust || cust.code === RETAIL_CUSTOMER_CODE;
    // Một mốc thời gian cho cả hóa đơn và các khoản thanh toán để đối soát quỹ khớp ngày.
    const docTime = documentTime(input, user);

    let finalPayments = [];
    let paid = 0;

    if (Array.isArray(input.payments) && input.payments.length > 0) {
        const rawPayments = orderedTender(input.payments);
        const totalGiven = amount(rawPayments.reduce((s, p) => s + p.amount, 0));
        paid = Math.min(totalGiven, total);

        if (paid > 0) {
            let remainingPaid = paid;
            for (const p of rawPayments) {
                if (remainingPaid <= 0) break;
                const alloc = Math.min(p.amount, remainingPaid);
                if (alloc > 0) {
                    finalPayments.push({ amount: alloc, method: p.method, ...docTime });
                    remainingPaid -= alloc;
                }
            }
        } else {
            finalPayments = [{ amount: 0, method: rawPayments[0]?.method || 'cash', ...docTime }];
        }
    } else {
        const given = amount(input.given ?? 0);
        paid = Math.min(given, total);
        const method = paymentMethod(input.paymentMethod || 'cash');
        finalPayments = [{ amount: paid, method, ...docTime }];
    }

    if (!cod && !exchange && retail && paid < total)
        fail('Khách lẻ chưa trả đủ tiền. Hãy chọn khách hàng để ghi nợ.');

    const distinctMethods = new Set(finalPayments.filter((p) => p.amount > 0).map((p) => p.method));
    const invoicePaymentMethod =
        distinctMethods.size > 1
            ? 'multi'
            : distinctMethods.size === 1
              ? Array.from(distinctMethods)[0]
              : finalPayments[0]?.method || 'cash';

    const id = code(data, 'HD');
    const invoice = {
        id,
        code: id,
        ...docTime,
        bookingVersion: 2,
        payments: finalPayments,
        customerId: retail ? null : cust.id,
        customerOldDebt: retail ? 0 : (cust.debt ?? 0),
        customer: cust?.name || options.receiverCustomerName || 'Khách lẻ',
        phone: cust?.phone || options.receiverPhone || 'Tại quầy',
        items,
        total,
        discount,
        paid,
        returnedTotal: 0,
        redPaid: paid < total,
        grayBg: false,
        status: 'completed',
        cashier: user.name,
        branch: br,
        paymentMethod: invoicePaymentMethod,
        note: input.note || '',
        cod,
        channel,
        copiedFrom: input.copiedFrom || '',
        copiedBy: input.copiedFrom ? user.name || '' : ''
    };
    data.invoices.unshift(invoice);
    if (!retail) {
        cust.totalSpent = amount(cust.totalSpent + total);
        cust.points = amount(cust.points + Math.floor(total / 100000));
        if (!cod && !deferDebt) cust.debt = amount(cust.debt + total - paid);
    }
    if (!exchange && finalPayments.length > 1) {
        for (const p of finalPayments) {
            if (p.amount > 0) {
                voucher(data, {
                    type: 'thu',
                    category: 'Bán hàng',
                    value: p.amount,
                    person: invoice.customer,
                    method: p.method,
                    branch: br,
                    invoiceId: id,
                    customerId: invoice.customerId,
                    time: docTime,
                    note: `Thu tiền bán hàng (${methodLabel(p.method).toLowerCase()}) hóa đơn ${id}`
                });
            }
        }
    } else if (!exchange) {
        voucher(data, {
            type: 'thu',
            category: 'Bán hàng',
            value: paid,
            person: invoice.customer,
            method: finalPayments[0]?.method || 'cash',
            branch: br,
            invoiceId: id,
            customerId: invoice.customerId,
            time: docTime,
            note: `Thu tiền bán hàng hóa đơn ${id}`
        });
    }
    return invoice;
}
function previousReturns(data, inv) {
    return data.returns.filter((r) => r.invoiceCode === inv.code);
}
function lineNet(inv, item) {
    if (Number.isFinite(item.netTotal)) return item.netTotal;
    const total = inv.items.reduce((s, i) => s + lineGrossTotal(i), 0);
    return total ? ratio(lineGrossTotal(item), inv.total, total, true) : 0;
}
// Reverse only the remaining receipts. An explicit refund method takes precedence.
function refundAllocations(inv, refund, requested) {
    const fallback = ['cash', 'transfer', 'card'].includes(inv.paymentMethod)
        ? inv.paymentMethod
        : 'cash';
    if (requested || !refund)
        return [{ method: paymentMethod(requested || fallback), amount: refund }];
    const balances = new Map();
    for (const p of inv.payments || []) {
        if (!['cash', 'transfer', 'card'].includes(p.method) || !Number.isSafeInteger(p.amount))
            continue;
        balances.set(p.method, (balances.get(p.method) || 0) + p.amount);
    }
    const allocations = [];
    let remaining = refund;
    for (const [method, net] of balances) {
        const value = Math.min(remaining, net);
        if (value > 0) allocations.push({ method, amount: value });
        remaining -= Math.max(0, value);
        if (!remaining) break;
    }
    if (remaining) allocations.push({ method: fallback, amount: remaining });
    return allocations;
}
// `options.settleInCash = false`: không chi quỹ phần tiền hàng trả; caller (đổi hàng) cấn trừ
// `slip.cashRefund` sang chứng từ thay thế. Chỉ gọi nội bộ, client không bật được cờ này.
function returnGoods(data, user, input, cancel = false, handlingShipment = false, options = {}) {
    requirePermission(user, handlingShipment ? 'shipping' : 'invoices');
    const settleInCash = options.settleInCash !== false;
    const inv = data.invoices.find((i) => i.id === input.invoiceId || i.code === input.invoiceId);
    if (!inv) fail('Không tìm thấy hóa đơn.');
    branch(data, user, branchOf(inv));
    if (inv.status === 'cancelled') fail('Hóa đơn đã hủy.', 409);
    if (!handlingShipment && shipmentBlocksReturn(data.delivery_orders, inv, cancel)) {
        fail(
            'Hóa đơn gắn với vận đơn. Hãy hủy, nhận hoàn hoặc đối soát COD tại Giao hàng trước.',
            409
        );
    }
    if (!inv.items.length) fail('Hóa đơn cũ thiếu chi tiết; cần đối soát trước khi hủy/trả.');
    if (!hasInvoiceAmounts(inv))
        fail('Cần đối soát tổng tiền và số đã trả của hóa đơn trước khi hoàn hàng.');
    const previous = previousReturns(data, inv),
        totals = new Map();
    if (previous.some((r) => r.returnValue == null))
        fail(
            'Hóa đơn có phiếu trả từ phiên bản cũ chưa đối soát tiền/nợ. Cần kiểm tra trước khi hoàn tiếp.'
        );
    for (const ret of previous)
        for (const it of ret.items) totals.set(it.code, (totals.get(it.code) || 0) + it.qty);
    const requested = cancel
        ? inv.items
              .map((i) => ({ code: i.code, qty: i.qty - (totals.get(i.code) || 0) }))
              .filter((i) => i.qty > 0)
        : input.items;
    if (!Array.isArray(requested) || (!requested.length && !cancel))
        fail('Chọn ít nhất một sản phẩm trả.');
    const seen = new Set();
    let value = 0;
    const items = requested.map((row) => {
        const item = inv.items.find((i) => i.code === row.code);
        if (!item || seen.has(row.code)) fail('Dòng trả hàng không hợp lệ.');
        seen.add(row.code);
        const qty = quantity(row.qty),
            returned = totals.get(row.code) || 0;
        if (qty > item.qty - returned) fail(`Số lượng trả ${row.code} vượt số lượng còn lại.`, 409);
        const p = product(data, item.code, branchOf(inv));
        const priorLines = previous.flatMap((r) => r.items.filter((i) => i.code === row.code));
        let imeis = [];
        if (p.hasImei || item.hasImei || item.imeis?.length) {
            const sold = item.imeis;
            const priorSerials = priorLines.flatMap((i) => i.imeis || []);
            if (
                !p.hasImei ||
                !Array.isArray(sold) ||
                sold.length !== item.qty ||
                new Set(sold).size !== sold.length ||
                priorLines.some((i) => !Array.isArray(i.imeis) || i.imeis.length !== i.qty) ||
                new Set(priorSerials).size !== priorSerials.length ||
                priorSerials.some((serial) => !sold.includes(serial))
            )
                fail('Chứng từ thiếu hoặc sai lịch sử IMEI; cần đối soát trước khi trả.');
            const available = sold.filter((serial) => !priorSerials.includes(serial));
            // Full cancellation has no ambiguous choice; partial returns must identify devices.
            imeis = cancel ? available : row.imeis;
            if (
                !Array.isArray(imeis) ||
                imeis.length !== qty ||
                new Set(imeis).size !== qty ||
                imeis.some((serial) => !available.includes(serial))
            )
                fail('Chọn đúng IMEI chưa trả của hóa đơn, khớp với số lượng trả.');
        }
        if (!Number.isSafeInteger(item.costPrice) || item.costPrice < 0)
            fail('Thiếu giá vốn lịch sử; cần đối soát trước khi hoàn kho.');
        if (item.imeiPrices)
            for (const serial of item.imeis || [])
                amount(item.imeiPrices[serial] ?? item.price ?? 0);
        const refund = amount(
            cumulativeRefund(
                amount(lineNet(inv, item)),
                lineGrossTotal(item),
                item,
                qty,
                imeis,
                priorLines,
                returned
            )
        );
        const restoredCost = averageCost(p.stock, p.costPrice, qty, item.costPrice);
        restoreStock(data, p, qty, imeis);
        p.costPrice = restoredCost;
        value += refund;
        return {
            ...item,
            qty,
            imeis,
            ...(item.imeiPrices && imeis.length
                ? {
                      imeiPrices: Object.fromEntries(
                          imeis.map((serial) => [serial, item.imeiPrices[serial] ?? item.price])
                      )
                  }
                : {}),
            total: refund,
            netTotal: refund,
            costPrice: item.costPrice ?? null
        };
    });
    const already = previous.reduce((s, r) => s + (r.returnValue ?? r.totalRefund), 0);
    // Last return receives rounding remainder for legacy discounted invoices.
    const fullyReturned = inv.items.every(
        (i) =>
            (totals.get(i.code) || 0) + (requested.find((r) => r.code === i.code)?.qty || 0) ===
            i.qty
    );
    if (fullyReturned && items.length) {
        const remaining = Math.max(0, inv.total - already);
        items.at(-1).total += remaining - value;
        items.at(-1).netTotal = items.at(-1).total;
        value = remaining;
    }
    const cust = customerFor(data, inv);
    const uncollected = Math.max(0, inv.total - already - inv.paid);
    const debtReduction = inv.cod ? 0 : Math.min(value, uncollected);
    const codReduction = inv.cod ? Math.min(value, uncollected) : 0;
    const refund = value - debtReduction - codReduction;
    // Ghi sổ theo giá trị hàng trả thực tế; chỉ phần hoàn bằng tiền mới rời quỹ.
    // Chế độ cấn trừ (đổi hàng) không chi quỹ; caller cấn `cashRefund` sang chứng từ mới.
    const settledValue = settleInCash ? refund : 0;
    if (debtReduction && !cust) fail('Không xác định được khách hàng để giảm công nợ.');
    if (cust) {
        cust.debt = Math.max(0, cust.debt - debtReduction);
        cust.totalSpent = Math.max(0, cust.totalSpent - value);
        cust.points = Math.max(
            0,
            cust.points -
                (Math.floor((inv.total - already) / 100000) -
                    Math.floor((inv.total - already - value) / 100000))
        );
    }
    // Phiếu trả lưu dưới dạng tổng tiền hoàn, kèm phần hoàn bằng tiền để đối soát sổ quỹ.
    const allocations = refundAllocations(inv, refund, input.refundMethod);
    // Chỉ phần khách đã thực trả (refund) rời khỏi hóa đơn gốc; phần giảm nợ không phải tiền.
    // Đổi hàng: khoản này chuyển sang hóa đơn mới (cấn trừ) thay vì chi ra quỹ.
    if (Array.isArray(inv.payments) && refund) {
        for (const part of allocations)
            inv.payments.push({ amount: -part.amount, method: part.method, ...timestamp() });
    }
    inv.paid = Math.max(0, inv.paid - refund);
    inv.returnedTotal = already + value;
    inv.hasReturned = !!(previous.length || items.length);
    inv.redPaid = inv.total - inv.returnedTotal > inv.paid;
    const method = allocations.length > 1 ? 'multi' : allocations[0].method,
        id = code(data, 'TH');
    const slip = {
        id,
        code: id,
        invoiceCode: inv.code,
        invoiceId: inv.id,
        ...timestamp(),
        customer: inv.customer,
        customerId: cust?.id || null,
        phone: inv.phone,
        items,
        // `totalRefund`: tiền thực chi ra quỹ (0 khi cấn trừ sang chứng từ đổi hàng).
        totalRefund: settledValue,
        // Phần giá trị hàng trả khách đã thực trả tiền (không gồm phần giảm nợ/COD).
        cashRefund: refund,
        returnValue: value,
        debtReduction,
        codReduction,
        ...(settledValue ? { refundPayments: allocations } : {}),
        refundMethod: methodLabel(method),
        reason: input.reason || '',
        cashier: user.name,
        branch: branchOf(inv),
        isCancellation: cancel
    };
    if (items.length) data.returns.unshift(slip);
    if (settledValue)
        for (const part of allocations)
            voucher(data, {
                type: 'chi',
                category: cancel ? 'Hủy hóa đơn' : 'Trả hàng bán',
                value: part.amount,
                person: inv.customer,
                method: part.method,
                branch: branchOf(inv),
                invoiceId: inv.id,
                customerId: cust?.id,
                note: `Hoàn tiền ${id} (${inv.code})`
            });
    if (cancel) {
        inv.status = 'cancelled';
        inv.cancelReason = input.reason || '';
        const cancelled = timestamp();
        inv.cancelTime = cancelled.time;
        inv.cancelledAt = cancelled.createdAt;
    }
    return slip;
}
function importGoods(data, user, input, options = {}) {
    requirePermission(user, 'imports');
    // `deferDebt`: người gọi (đổi hàng NCC) tự chốt công nợ sau khi đã cấn trừ hàng trả.
    const deferDebt = options.deferDebt === true;
    const br = branch(data, user, input.branch),
        supplier = data.suppliers.find((s) => s.code === input.supplierCode);
    if (!supplier) fail('Chọn nhà cung cấp hợp lệ.');
    if (!Array.isArray(input.items) || !input.items.length) fail('Phiếu nhập trống.');
    const allImeis = new Set([
            ...data.products.flatMap((p) => p.imeis || []),
            ...data.transfers
                .filter((t) => t.status === 'shipping')
                .flatMap((t) => t.items.flatMap((i) => i.imeis || []))
        ]),
        seen = new Set();
    const items = input.items.map((row) => {
        require('./media-validation').validateMedia(row);
        if (seen.has(row.code)) fail('Dòng sản phẩm trùng.');
        seen.add(row.code);
        const p = product(data, row.code, br),
            qty = quantity(row.qty),
            price = amount(row.price),
            salePrice = amount(row.salePrice ?? p.price, 'Giá bán'),
            imeis = row.imeis || [],
            stockBefore = amount(p.stock, 'Tồn kho'),
            costPriceBefore = amount(p.costPrice, 'Giá vốn'),
            salePriceBefore = amount(p.price, 'Giá bán'),
            imeiSalePricesBefore = {},
            imeiSalePricesAfter = {};
        const explicitImeiPrices = Object.values(row.imeiDetails || {}).some(
            (detail) => detail && detail.salePrice !== undefined
        );
        const explicitSalePrice = row.salePrice !== undefined || explicitImeiPrices;
        const requestedSerialPrice = (serial) =>
            row.imeiDetails?.[serial]?.salePrice !== undefined
                ? amount(row.imeiDetails[serial].salePrice, 'Giá bán IMEI')
                : row.salePrice !== undefined
                  ? salePrice
                  : undefined;
        // Chỉ đòi quyền sửa giá khi giá thực sự đổi; nhập hàng với giá mặc định thì không cần.
        const managesImei = p.hasImei || row.hasImei;
        const changesSalePrice = managesImei
            ? imeis.some((serial) => {
                  const next = requestedSerialPrice(serial);
                  return next !== undefined && next !== imeiSalePrice(p, serial);
              })
            : row.salePrice !== undefined && salePrice !== p.price;
        if (changesSalePrice) requirePermission(user, 'posPrice');
        if (changesSalePrice && !salePrice && !managesImei) fail('Giá bán phải lớn hơn 0.');
        const importedSerials = new Set(p.hasImei || row.hasImei ? imeis : []);
        if (Object.keys(row.imeiDetails || {}).some((serial) => !importedSerials.has(serial)))
            fail('Chi tiết IMEI chỉ được chứa các máy thuộc dòng nhập hàng.');
        if (!p.hasImei && row.hasImei) {
            const siblings = data.products.filter((other) => other.code === p.code);
            if (siblings.some((other) => other.stock > 0 || productHasHistory(data, other)))
                fail(
                    'Cần đối soát hàng đang tồn hoặc lịch sử giao dịch trước khi bật quản lý IMEI.'
                );
        }
        if (p.hasImei || row.hasImei) {
            if (
                !Array.isArray(imeis) ||
                imeis.length !== qty ||
                new Set(imeis).size !== qty ||
                imeis.some((im) => typeof im !== 'string' || !im || allImeis.has(im))
            )
                fail(`IMEI ${p.code} thiếu hoặc trùng.`);
            imeis.forEach((im) => allImeis.add(im));
            if (!p.hasImei) {
                for (const other of data.products) {
                    if (other.code === p.code) other.hasImei = true;
                }
            }
            p.hasImei = true;
            p.imeis = (p.imeis || []).concat(imeis);
            for (const serial of imeis) {
                const oldDetail = p.imeiDetails?.[serial];
                if (
                    explicitSalePrice &&
                    oldDetail &&
                    Number.isSafeInteger(oldDetail.salePrice) &&
                    oldDetail.salePrice >= 0
                )
                    imeiSalePricesBefore[serial] = oldDetail.salePrice;
            }
            if (row.imeiDetails && typeof row.imeiDetails === 'object')
                p.imeiDetails = { ...(p.imeiDetails || {}), ...row.imeiDetails };
            if (!p.imeiDetails || typeof p.imeiDetails !== 'object' || Array.isArray(p.imeiDetails))
                p.imeiDetails = {};
            for (const serial of imeis) {
                const detail = p.imeiDetails?.[serial] || {};
                const requestedPrice = row.imeiDetails?.[serial]?.salePrice;
                const detailPrice =
                    requestedPrice !== undefined
                        ? amount(requestedPrice, 'Giá bán IMEI')
                        : row.salePrice !== undefined
                          ? salePrice
                          : undefined;
                if (detailPrice !== undefined) {
                    if (!detailPrice) fail(`Giá bán IMEI ${serial} phải lớn hơn 0.`);
                    p.imeiDetails[serial] = { ...detail, salePrice: detailPrice };
                    imeiSalePricesAfter[serial] = detailPrice;
                }
            }
            if (!p.images || !p.images.length) {
                const firstWithImg = imeis.find((im) => p.imeiDetails?.[im]?.images?.length);
                if (firstWithImg) {
                    p.images = p.imeiDetails[firstWithImg].images;
                    if (p.imeiDetails[firstWithImg].condition)
                        p.condition = p.imeiDetails[firstWithImg].condition;
                    if (p.imeiDetails[firstWithImg].conditionDetail)
                        p.conditionDetail = p.imeiDetails[firstWithImg].conditionDetail;
                }
            }
        } else {
            if (Array.isArray(row.images) && row.images.length) {
                p.images = row.images;
            }
            if (row.videoUrl) p.videoUrl = row.videoUrl;
            if (row.condition) p.condition = row.condition;
            if (row.conditionDetail) p.conditionDetail = row.conditionDetail;
        }
        // Giá dòng IMEI chỉ là mặc định của lô mới, không định giá lại hàng tồn.
        if (!p.hasImei) p.price = salePrice;
        p.costPrice = averageCost(p.stock, p.costPrice, qty, price);
        p.stock = amount(p.stock + qty, 'Tồn kho');
        return {
            code: p.code,
            name: p.name,
            qty,
            price,
            ...(explicitSalePrice
                ? {
                      salePrice,
                      salePriceBefore,
                      salePriceAfter: p.price,
                      ...(imeis.length ? { imeiSalePricesBefore, imeiSalePricesAfter } : {})
                  }
                : {}),
            total: amount(qty * price),
            hasImei: p.hasImei,
            imeis,
            imeiDetails: row.imeiDetails || {},
            images: Array.isArray(row.images) ? row.images : [],
            videoUrl: row.videoUrl || '',
            condition: row.condition || 'new',
            conditionDetail: row.conditionDetail || '',
            stockBefore,
            stockAfter: p.stock,
            costPriceBefore,
            costPriceAfter: p.costPrice
        };
    });
    const total = amount(items.reduce((s, i) => s + i.total, 0)),
        paid = amount(input.paid);
    if (paid > total) fail('Tiền trả vượt tổng nhập.');
    const id = code(data, 'PN'),
        method = paymentMethod(
            input.paymentMethod === 'bank'
                ? 'transfer'
                : input.paymentMethod === 'debt'
                  ? 'cash'
                  : input.paymentMethod
        );
    // Phiếu nhập và phiếu chi cùng một mốc thời gian để sổ quỹ khớp ngày nhập.
    // `options.time`: mốc đã xác thực do người gọi nội bộ (đổi hàng NCC) truyền vào.
    const docTime = options.time || documentTime(input, user);
    const record = {
        id,
        code: id,
        ...docTime,
        nccCode: supplier.code,
        nccName: supplier.name,
        supplierId: supplier.id,
        items,
        needPay: total,
        paid,
        paymentMethod: method,
        note: input.note || '',
        status: 'imported',
        creator: user.name,
        branch: br,
        copiedFrom: input.copiedFrom || '',
        copiedBy: input.copiedFrom ? user.name || '' : ''
    };
    if (!deferDebt) supplier.debt = amount(supplier.debt + total - paid);
    supplier.totalBought = amount(supplier.totalBought + total);
    data.imports.unshift(record);
    voucher(data, {
        type: 'chi',
        category: 'Nhập hàng',
        value: paid,
        person: supplier.name,
        method,
        branch: br,
        supplierId: supplier.id,
        time: docTime,
        note: `Nhập hàng ${id}`
    });
    return record;
}
// Hóa đơn (trong danh sách) còn giữ sản phẩm thuộc `codes` chưa được trả lại.
// Hóa đơn đã hủy coi như đã trả hết vì hủy hóa đơn hoàn toàn bộ phần còn lại.
function unsettledImportSales(data, invoices, codes) {
    return invoices.filter((inv) => {
        if (inv.status === 'cancelled') return false;
        const returned = new Map();
        for (const ret of data.returns || [])
            if (ret.invoiceCode === inv.code)
                for (const row of ret.items || [])
                    returned.set(row.code, (returned.get(row.code) || 0) + (Number(row.qty) || 0));
        return (inv.items || []).some(
            (row) => codes.has(row.code) && (Number(row.qty) || 0) > (returned.get(row.code) || 0)
        );
    });
}
function cancelImport(data, user, input) {
    requirePermission(user, 'imports');
    const imp = data.imports.find((i) => i.id === input.importId || i.code === input.importId);
    if (!imp) fail('Không tìm thấy phiếu nhập.');
    if (imp.status === 'cancelled') fail('Phiếu nhập đã hủy.', 409);
    if ((data.cashbook || []).some((c) => c.importId === imp.id))
        fail('Phiếu nhập đã có chứng từ hoàn tiền; cần đối soát thủ công.', 409);
    if (
        (data.import_returns || []).some(
            (r) => r.importId === imp.id || r.importCode === imp.code
        ) ||
        (data.exchanges || []).some(
            (ex) => ex.sourceCode === imp.code || ex.exchangeCode === imp.code
        )
    )
        fail('Phiếu nhập đã có chứng từ trả/đổi hàng; cần đối soát thủ công.', 409);
    const br = branchOf(imp);
    branch(data, user, br);
    const importedCodes = new Set((imp.items || []).map((row) => row.code));
    const importedImeis = new Set((imp.items || []).flatMap((row) => row.imeis || []));
    const docAfterImport = (doc) =>
        (typeof doc.createdAt === 'string' && doc.createdAt > imp.createdAt) ||
        (typeof doc.receivedAt === 'string' && doc.receivedAt > imp.createdAt);
    const touchesImport = (doc) =>
        doc !== imp &&
        docAfterImport(doc) &&
        (doc.items || []).some((row) => importedCodes.has(row.code));
    const touchesImportedImei = (doc) =>
        importedImeis.size > 0 &&
        (doc.items || []).some((row) => (row.imeis || []).some((im) => importedImeis.has(im)));
    // Hàng đã bán phải được trả (hoặc hủy hóa đơn) trước; khi hóa đơn đã trả hết thì
    // cặp bán/trả đã triệt tiêu nên không còn chặn hủy phiếu nhập.
    const laterInvoices = (data.invoices || []).filter(
        (inv) => branchOf(inv) === br && (touchesImport(inv) || touchesImportedImei(inv))
    );
    const unsettled = unsettledImportSales(data, laterInvoices, importedCodes);
    if (unsettled.length) {
        const codes = unsettled
            .slice(0, 5)
            .map((inv) => inv.code)
            .join(', ');
        const more = unsettled.length > 5 ? ` (và ${unsettled.length - 5} hóa đơn khác)` : '';
        fail(
            `Sản phẩm của phiếu nhập đã được bán ở hóa đơn ${codes}${more}. Vui lòng trả hàng hoặc hủy hóa đơn trước khi hủy phiếu nhập.`,
            409
        );
    }
    const laterInvoiceCodes = new Set(laterInvoices.map((inv) => inv.code));
    if (
        ['imports', 'stocktakes', 'import_returns'].some((table) =>
            (data[table] || []).some((doc) => branchOf(doc) === br && touchesImport(doc))
        ) ||
        // Phiếu trả của hóa đơn bán sau phiếu nhập là chứng từ đảo hợp lệ; phiếu trả của
        // hóa đơn cũ hơn phiếu nhập làm thay đổi tồn/giá vốn nên vẫn phải đối soát.
        (data.returns || []).some(
            (doc) =>
                branchOf(doc) === br &&
                touchesImport(doc) &&
                !laterInvoiceCodes.has(doc.invoiceCode)
        ) ||
        (data.transfers || []).some(
            (doc) => (doc.fromBranch === br || doc.toBranch === br) && touchesImport(doc)
        )
    )
        fail('Đã có chứng từ phát sinh sau phiếu nhập; cần đối soát thủ công.', 409);

    // Verify stock and IMEIs before deducting
    (imp.items || []).forEach((row) => {
        const p = product(data, row.code, br);
        if (
            !Number.isSafeInteger(row.stockBefore) ||
            !Number.isSafeInteger(row.stockAfter) ||
            !Number.isSafeInteger(row.costPriceBefore) ||
            !Number.isSafeInteger(row.costPriceAfter)
        )
            fail('Phiếu nhập cũ thiếu dữ liệu giá vốn; cần đối soát thủ công.', 409);
        if (p.stock !== row.stockAfter || p.costPrice !== row.costPriceAfter)
            fail('Tồn kho hoặc giá vốn đã thay đổi sau khi nhập; cần đối soát thủ công.', 409);
        if (row.salePriceAfter !== undefined && Number(p.price) !== Number(row.salePriceAfter))
            fail('Giá bán đã thay đổi sau khi nhập; cần đối soát thủ công.', 409);
        if (row.imeiSalePricesAfter) {
            for (const [serial, expected] of Object.entries(row.imeiSalePricesAfter)) {
                const current = p.imeiDetails?.[serial]?.salePrice;
                if (Number(current ?? p.price) !== Number(expected))
                    fail('Giá bán IMEI đã thay đổi sau khi nhập; cần đối soát thủ công.', 409);
            }
        }
        if (p.stock < row.qty) {
            fail(
                `Tồn kho "${p.name}" (${p.code}) không đủ để hủy phiếu nhập (hiện còn ${p.stock}, cần trừ ${row.qty}).`,
                409
            );
        }
        if (row.hasImei && Array.isArray(row.imeis) && row.imeis.length) {
            const currentImeis = new Set(p.imeis || []);
            const missing = row.imeis.filter((im) => !currentImeis.has(im));
            if (missing.length > 0) {
                fail(
                    `Một số IMEI của phiếu nhập đã xuất hoặc bán: ${missing.slice(0, 3).join(', ')}...`,
                    409
                );
            }
        }
    });

    // 2. Deduct stock and remove IMEIs
    (imp.items || []).forEach((row) => {
        const p = product(data, row.code, br);
        p.stock = amount(row.stockBefore, 'Tồn kho');
        p.costPrice = amount(row.costPriceBefore, 'Giá vốn');
        if (row.salePriceBefore !== undefined) p.price = amount(row.salePriceBefore, 'Giá bán');
        if (row.hasImei && Array.isArray(row.imeis) && row.imeis.length) {
            const toRemove = new Set(row.imeis);
            p.imeis = (p.imeis || []).filter((im) => !toRemove.has(im));
            if (p.imeiDetails && typeof p.imeiDetails === 'object') {
                for (const serial of toRemove) {
                    const detail = p.imeiDetails[serial];
                    const before = row.imeiSalePricesBefore?.[serial];
                    if (detail && before !== undefined) {
                        detail.salePrice = before;
                    } else {
                        delete p.imeiDetails[serial];
                    }
                }
            }
        }
    });

    // 3. Reconcile supplier debt and totalBought
    const supplier = data.suppliers.find((s) => s.id === imp.supplierId || s.code === imp.nccCode);
    const total = amount(imp.needPay || 0);
    const paid = amount(imp.paid || 0);
    const unpaid = amount(total - paid);
    if (supplier) {
        if (supplier.debt < unpaid || supplier.totalBought < total)
            fail('Công nợ hoặc tổng nhập nhà cung cấp đã thay đổi; cần đối soát thủ công.', 409);
        supplier.debt = amount(supplier.debt - unpaid);
        supplier.totalBought = amount(supplier.totalBought - total);
    }

    // 4. Reverse cashbook payment if paid > 0 (creates a receipt voucher 'thu')
    if (paid > 0) {
        const rawMethod = input.refundMethod || imp.paymentMethod;
        const normalizedMethod =
            rawMethod === 'Tiền mặt'
                ? 'cash'
                : rawMethod === 'Chuyển khoản' || rawMethod === 'bank'
                  ? 'transfer'
                  : rawMethod === 'Thẻ'
                    ? 'card'
                    : rawMethod;
        const method = paymentMethod(normalizedMethod);
        voucher(data, {
            type: 'thu',
            category: 'Hủy phiếu nhập',
            value: paid,
            person: supplier ? supplier.name : imp.nccName || 'Nhà cung cấp',
            method,
            branch: br,
            supplierId: supplier ? supplier.id : null,
            importId: imp.id,
            importCode: imp.code,
            note: `Hoàn tiền hủy phiếu nhập ${imp.code}`
        });
    }

    // 5. Update import status
    imp.status = 'cancelled';
    imp.cancelReason = input.reason || '';
    const cancelled = timestamp();
    imp.cancelTime = cancelled.time;
    imp.cancelledAt = cancelled.createdAt;
    return imp;
}

// Kiểm tra danh sách IMEI của một dòng trả hàng nhập: phải thuộc phiếu nhập, chưa trả lần trước,
// và còn trong kho. Trả về mảng IMEI đã xác thực (rỗng nếu mặt hàng không quản lý IMEI).
function checkReturnImeis({ item, row, qty, p, returnedSerials }) {
    if (!(item.hasImei || item.imeis?.length)) return [];
    const imported = item.imeis || [];
    if (
        !Array.isArray(imported) ||
        imported.length !== item.qty ||
        new Set(imported).size !== imported.length
    )
        fail(
            `Phiếu nhập thiếu hoặc sai lịch sử IMEI của "${item.name}" (${item.code}); cần đối soát trước khi trả.`,
            409
        );
    const available = imported.filter((serial) => !returnedSerials.has(serial));
    const imeis = Array.isArray(row.imeis) ? row.imeis : [];
    if (
        imeis.length !== qty ||
        new Set(imeis).size !== qty ||
        imeis.some((serial) => !available.includes(serial))
    )
        fail(`Chọn đúng IMEI chưa trả của "${item.name}", khớp với số lượng trả.`);
    // Máy phải còn trong kho chi nhánh này; đã bán hoặc chuyển đi thì không trả được.
    const current = new Set(p.imeis || []);
    const missing = imeis.filter((serial) => !current.has(serial));
    if (missing.length)
        fail(
            `IMEI đã xuất khỏi kho, không thể trả nhà cung cấp: ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}.`,
            409
        );
    return imeis;
}

// Trừ tồn và gỡ IMEI khi trả hàng nhập.
// Hàng ra khỏi kho theo giá vốn bình quân hiện tại nên giá vốn bình quân KHÔNG đổi;
// tiền nhà cung cấp hoàn lại tính theo giá nhập của dòng phiếu nhập (xử lý ở nơi gọi).
function applyReturnedStock(p, qty, imeis) {
    p.stock = amount(p.stock - qty);
    if (imeis.length) {
        const toRemove = new Set(imeis);
        p.imeis = (p.imeis || []).filter((serial) => !toRemove.has(serial));
        if (p.imeiDetails && typeof p.imeiDetails === 'object')
            imeis.forEach((serial) => delete p.imeiDetails[serial]);
    }
}

// Dư nợ thực tế còn lại của một phiếu nhập:
// cần trả − đã trả − phần nợ đã cấn trừ qua các lần trả hàng nhập.
// Dùng chung cho trả hàng nhập và thanh toán nợ NCC để không tính trùng khi trả nhiều đợt.
function importOutstandingDebt(data, imp) {
    const paid = amount(imp.paid || 0);
    const needPay = amount(imp.needPay || 0);
    const reduced = (data.import_returns || [])
        .filter((r) => r && r.importCode === imp.code)
        .reduce((sum, r) => sum + (Number(r.debtReduced) || 0), 0);
    return Math.max(0, needPay - paid - reduced);
}

// Trả hàng nhập (một phần hoặc toàn bộ) cho nhà cung cấp.
// Không sửa phiếu nhập gốc: mỗi lần trả là chứng từ riêng trong `import_returns`,
// nhờ vậy đối chiếu được lịch sử và trả được nhiều đợt.
function importReturn(data, user, input, options = {}) {
    requirePermission(user, 'imports');
    const imp = data.imports.find((i) => i.id === input.importId || i.code === input.importId);
    if (!imp) fail('Không tìm thấy phiếu nhập.');
    if (imp.status === 'cancelled') fail('Phiếu nhập đã hủy; không trả hàng được.', 409);
    const br = branchOf(imp);
    branch(data, user, br);
    if (!Array.isArray(imp.items) || !imp.items.length)
        fail('Phiếu nhập cũ thiếu chi tiết; cần đối soát trước khi trả.');

    // Tổng đã trả của các lần trước, theo mặt hàng và theo IMEI.
    const previous = (data.import_returns || []).filter((r) => r.importCode === imp.code);
    const returnedQty = new Map(),
        returnedSerials = new Set();
    for (const ret of previous)
        for (const row of ret.items || []) {
            returnedQty.set(row.code, (returnedQty.get(row.code) || 0) + (Number(row.qty) || 0));
            for (const serial of row.imeis || []) returnedSerials.add(serial);
        }

    if (!Array.isArray(input.items) || !input.items.length)
        fail('Chọn ít nhất một sản phẩm để trả nhà cung cấp.');

    const supplier = data.suppliers.find((s) => s.id === imp.supplierId || s.code === imp.nccCode);
    const seen = new Set();
    const items = input.items.map((row) => {
        const item = imp.items.find((i) => i.code === row.code);
        if (!item || seen.has(row.code)) fail('Dòng trả hàng không hợp lệ.');
        seen.add(row.code);
        const qty = quantity(row.qty);
        const already = returnedQty.get(row.code) || 0;
        if (qty > item.qty - already)
            fail(
                `Số lượng trả "${item.name}" (${item.code}) vượt số còn lại của phiếu nhập (còn ${item.qty - already}).`,
                409
            );
        const p = product(data, item.code, br);
        const imeis = checkReturnImeis({ item, row, qty, p, returnedSerials, already });
        // Phiếu nhập lưu giá nhập ở `price`; thiếu thì không tính được tiền hoàn.
        if (!Number.isSafeInteger(item.price) || item.price < 0)
            fail('Phiếu nhập thiếu giá nhập lịch sử; cần đối soát trước khi trả.');
        if (p.stock < qty)
            fail(
                `Tồn kho "${p.name}" (${p.code}) không đủ để trả (hiện còn ${p.stock}, cần trừ ${qty}).`,
                409
            );
        const refund = amount(qty * item.price);
        applyReturnedStock(p, qty, imeis);
        return {
            code: item.code,
            name: item.name,
            qty,
            price: item.price,
            total: refund,
            hasImei: Boolean(item.hasImei || imeis.length),
            imeis,
            // Giá vốn bình quân lúc trả, để đối soát chênh lệch với giá nhập.
            costPrice: amount(p.costPrice)
        };
    });

    const totalRefund = amount(items.reduce((sum, row) => sum + row.total, 0));
    // Dư nợ thực tế sau khi trừ các lần trả trước; tránh cấn trùng công nợ khi trả nhiều đợt.
    const unpaid = importOutstandingDebt(data, imp);
    // Phần chưa trả nhà cung cấp được cấn trừ trước; phần dư mới là tiền họ hoàn lại.
    const debtReduced = Math.min(unpaid, totalRefund);
    // `options.settleInCash = false` (chỉ đổi hàng gọi nội bộ): không ghi phiếu thu,
    // caller cấn phần NCC phải hoàn sang phiếu nhập mới. Client không bật được cờ này.
    const settleInCash = options.settleInCash !== false;
    const cashBack = settleInCash ? amount(totalRefund - debtReduced) : 0;
    if (supplier) {
        if (supplier.debt < debtReduced)
            fail('Công nợ nhà cung cấp đã thay đổi; cần đối soát thủ công.', 409);
        supplier.debt = amount(supplier.debt - debtReduced);
        supplier.totalBought = amount(supplier.totalBought - totalRefund);
    }

    const id = code(data, 'PTN');
    const record = {
        id,
        code: id,
        importCode: imp.code,
        ...(options.time || timestamp()),
        nccCode: imp.nccCode || supplier?.code || '',
        nccName: imp.nccName || supplier?.name || '',
        supplierId: supplier?.id || imp.supplierId || null,
        items,
        totalRefund,
        debtReduced,
        cashBack,
        // Phần NCC phải hoàn được cấn sang phiếu nhập thay thế (chỉ khác 0 khi đổi hàng).
        settledValue: settleInCash ? 0 : amount(totalRefund - debtReduced),
        refundMethod: paymentMethod(input.refundMethod || 'cash'),
        reason: typeof input.reason === 'string' ? input.reason.trim().slice(0, 500) : '',
        cashier: user.name || '',
        branch: br
    };
    if (!Array.isArray(data.import_returns)) data.import_returns = [];
    data.import_returns.unshift(record);

    // Chỉ ghi phiếu thu khi nhà cung cấp thực sự hoàn tiền; phần bù công nợ không sinh quỹ.
    if (cashBack > 0) {
        voucher(data, {
            type: 'thu',
            category: 'Trả hàng nhập',
            value: cashBack,
            person: supplier ? supplier.name : imp.nccName || 'Nhà cung cấp',
            method: record.refundMethod,
            branch: br,
            supplierId: supplier ? supplier.id : null,
            importId: imp.id,
            importCode: imp.code,
            time: options.time,
            note: `Nhà cung cấp hoàn tiền trả hàng nhập ${imp.code} (${id})`
        });
    }
    return record;
}

function payDebt(data, user, input) {
    if (!['thu', 'chi'].includes(input.type)) fail('Loại thanh toán không hợp lệ.');
    const supplier = input.type === 'chi';
    requirePermission(user, supplier ? 'cashbook' : 'customers');
    const br = branch(data, user, input.branch),
        partner = (supplier ? data.suppliers : data.customers).find(
            (x) => x.id === input.partnerId || x.code === input.partnerId
        );
    if (!partner) fail('Không tìm thấy đối tác.');
    const value = quantity(input.amount);
    if (value > partner.debt) fail('Số tiền vượt công nợ hiện tại.');
    const method = paymentMethod(input.method || 'cash');
    let rest = value;
    const allocations = [];
    const documents = (supplier ? data.imports : data.invoices).filter(
        (i) =>
            i.status !== 'cancelled' &&
            // Hóa đơn COD không cộng vào công nợ khách; tiền thu qua đối soát COD. Phân bổ thu nợ
            // vào đây sẽ khiến hóa đơn nợ thật vẫn treo và COD bị thu thêm lần nữa khi đối soát.
            (supplier || !i.cod) &&
            (supplier
                ? i.supplierId === partner.id || i.nccCode === partner.code
                : i.customerId === partner.id ||
                  (!Object.hasOwn(i, 'customerId') &&
                      i.phone === partner.phone &&
                      data.customers.filter((c) => c.phone === partner.phone).length === 1))
    );
    // Dư nợ từng chứng từ; phiếu nhập trừ cả phần đã cấn qua trả hàng nhập. Dùng chung cho
    // nợ đầu kỳ và vòng phân bổ để không trả thừa vào phiếu đã trả hàng.
    const outstanding = (doc) =>
        supplier
            ? importOutstandingDebt(data, doc)
            : Math.max(0, doc.total - (doc.returnedTotal || 0) - doc.paid);
    const openingDebt = Math.max(
        0,
        partner.debt - documents.reduce((sum, d) => sum + outstanding(d), 0)
    );
    const allowed = allowedBranches(user, data);
    for (const doc of documents
        .filter((d) => allowed.includes(branchOf(d)))
        .slice()
        .reverse()) {
        const debt = outstanding(doc),
            allocated = Math.min(rest, debt);
        if (!allocated) continue;
        doc.paid += allocated;
        doc.redPaid = allocated < debt;
        if (Array.isArray(doc.payments))
            doc.payments.push({ amount: allocated, method, ...timestamp() });
        rest -= allocated;
        allocations.push({ documentId: doc.id, amount: allocated });
    }
    if (rest > openingDebt)
        fail('Khoản thanh toán liên quan chứng từ ngoài chi nhánh được cấp quyền.', 403);
    // Unallocated portion settles explicitly stored opening debt of legacy partners.
    partner.debt -= value;
    voucher(data, {
        type: supplier ? 'chi' : 'thu',
        category: supplier ? 'Chi trả nợ NCC' : 'Thu nợ khách hàng',
        value,
        person: partner.name,
        method,
        branch: br,
        customerId: supplier ? null : partner.id,
        supplierId: supplier ? partner.id : null,
        allocations,
        note: input.note || 'Thanh toán công nợ'
    });
    return { amount: value, allocations, openingDebtPaid: rest };
}
function cashEntry(data, user, input) {
    requirePermission(user, 'cashbook');
    const br = branch(data, user, input.branch);
    if (!['thu', 'chi'].includes(input.type)) fail('Loại phiếu không hợp lệ.');
    if (!input.person?.trim()) fail('Nhập người nộp/nhận.');
    voucher(data, {
        type: input.type,
        category: input.category,
        person: input.person,
        note: input.note,
        value: quantity(input.amount),
        method: paymentMethod(input.method),
        branch: br
    });
    return data.cashbook[0];
}
function transfer(data, user, input) {
    requirePermission(user, 'transfers');
    const from = branch(data, user, input.fromBranch),
        to = input.toBranch;
    if (from === to || !data.branches.some((b) => b.name === to))
        fail('Chi nhánh nhận không hợp lệ.');
    if (!Array.isArray(input.items) || !input.items.length) fail('Phiếu chuyển trống.');
    const seen = new Set();
    const items = input.items.map((row) => {
        if (seen.has(row.code)) fail('Dòng chuyển trùng.');
        seen.add(row.code);
        const p = product(data, row.code, from),
            qty = quantity(row.qty);
        const dest = data.products.find((pr) => pr.code === p.code && branchOf(pr) === to);
        if (dest && !!dest.hasImei !== !!p.hasImei)
            fail('Kiểu quản lý serial không khớp giữa hai kho.', 409);
        const imeis = takeStock(p, qty, row.imeis);
        return {
            code: p.code,
            name: p.name,
            unit: p.unit,
            qty,
            price: p.costPrice,
            total: amount(p.costPrice * qty),
            hasImei: p.hasImei,
            imeis,
            imeiDetails: structuredClone(
                Object.fromEntries(
                    imeis
                        .filter((im) => Object.hasOwn(p.imeiDetails || {}, im))
                        .map((im) => [im, p.imeiDetails[im]])
                )
            ),
            productSnapshot: {
                category: p.category,
                price: p.price,
                barcode: p.barcode,
                minStock: p.minStock,
                status: p.status,
                images: Array.isArray(p.images) ? [...p.images] : [],
                videoUrl: p.videoUrl || '',
                condition: p.condition || 'new',
                conditionDetail: p.conditionDetail || '',
                description: p.description || ''
            }
        };
    });
    const id = code(data, 'PCH'),
        record = {
            id,
            code: id,
            ...timestamp(),
            fromBranch: from,
            toBranch: to,
            cashier: user.name,
            status: 'shipping',
            totalQty: amount(items.reduce((s, i) => s + i.qty, 0)),
            totalValue: amount(items.reduce((s, i) => s + i.total, 0)),
            note: input.note || '',
            items
        };
    data.transfers.unshift(record);
    return record;
}
function receive(data, user, input) {
    requirePermission(user, 'transfers');
    const record = data.transfers.find((r) => r.id === input.id);
    if (!record || record.status !== 'shipping') fail('Phiếu không ở trạng thái đang chuyển.', 409);
    branch(data, user, record.toBranch);
    for (const item of record.items) {
        let p = data.products.find((p) => p.code === item.code && branchOf(p) === record.toBranch);
        if (!p) {
            const source = data.products.find(
                (p) => p.code === item.code && branchOf(p) === record.fromBranch
            );
            p = {
                ...item.productSnapshot,
                id: code(data, 'SP'),
                code: item.code,
                name: item.name,
                unit: item.unit,
                costPrice: item.price,
                stock: 0,
                price: item.productSnapshot?.price ?? source?.price ?? item.price,
                category: item.productSnapshot?.category ?? source?.category ?? '',
                images:
                    item.productSnapshot?.images ??
                    (Array.isArray(source?.images) ? [...source.images] : []),
                videoUrl: item.productSnapshot?.videoUrl ?? source?.videoUrl ?? '',
                condition: item.productSnapshot?.condition ?? source?.condition ?? 'new',
                conditionDetail:
                    item.productSnapshot?.conditionDetail ?? source?.conditionDetail ?? '',
                description: item.productSnapshot?.description ?? source?.description ?? '',
                branch: record.toBranch,
                hasImei: !!item.hasImei,
                imeis: [],
                // Transfers created before status was snapshotted fall back to the source product.
                status: item.productSnapshot?.status ?? source?.status ?? 'active'
            };
            data.products.push(p);
        }
        if (!!p.hasImei !== !!item.hasImei) fail('Kiểu quản lý serial không khớp giữa hai kho.');
        p.costPrice = averageCost(p.stock, p.costPrice, item.qty, item.price);
        restoreStock(data, p, item.qty, item.imeis || [], record.id);
        const source = data.products.find(
            (row) => row.code === item.code && branchOf(row) === record.fromBranch
        );
        const details = item.imeiDetails ?? source?.imeiDetails ?? {};
        p.imeiDetails = {
            ...(p.imeiDetails || {}),
            ...structuredClone(
                Object.fromEntries(
                    (item.imeis || [])
                        .filter((im) => Object.hasOwn(details, im))
                        .map((im) => [im, details[im]])
                )
            )
        };
    }
    record.status = 'completed';
    const received = timestamp();
    record.receivedTime = received.time;
    record.receivedAt = received.createdAt;
    record.receiver = user.name;
    return record;
}
function stocktake(data, user, input) {
    requirePermission(user, 'stocktakes');
    let record;
    if (input.id) {
        record = data.stocktakes.find((r) => r.id === input.id);
        if (!record || record.status !== 'draft') fail('Phiếu kiểm không còn là bản nháp.', 409);
        branch(data, user, branchOf(record));
    } else {
        const br = branch(data, user, input.branch);
        if (!Array.isArray(input.items) || !input.items.length) fail('Phiếu kiểm trống.');
        const id = code(data, 'PKK');
        record = {
            id,
            code: id,
            ...timestamp(),
            cashier: user.name,
            branch: br,
            status: 'draft',
            note: input.note || '',
            items: input.items.map((row) => {
                const p = product(data, row.code, br);
                if (row.systemStock !== p.stock)
                    fail('Tồn kho đã thay đổi. Hãy kiểm đếm lại.', 409);
                return {
                    code: p.code,
                    name: p.name,
                    unit: p.unit,
                    systemStock: p.stock,
                    actualStock: amount(row.actualStock, 'Tồn thực tế'),
                    variance: row.actualStock - p.stock,
                    reason: row.reason || '',
                    imeis: row.imeis
                };
            })
        };
        if (new Set(record.items.map((i) => i.code)).size !== record.items.length)
            fail('Dòng kiểm trùng.');
        data.stocktakes.unshift(record);
    }
    if (input.balance) {
        for (const item of record.items) {
            const p = product(data, item.code, branchOf(record));
            if (p.stock !== item.systemStock)
                fail('Có phát sinh sau khi kiểm đếm; cần lập lại phiếu kiểm.', 409);
            if (p.hasImei && item.actualStock !== p.stock)
                fail(
                    'Hàng quản lý serial cần đối soát IMEI bằng nghiệp vụ nhập/trả/chuyển trước khi cân bằng.'
                );
            p.stock = item.actualStock;
        }
        record.status = 'balanced';
    }
    record.totalActual = record.items.reduce((s, i) => s + i.actualStock, 0);
    record.totalVariance = record.items.reduce((s, i) => s + i.variance, 0);
    return record;
}

// ============================================================
// Shared Warehouse (Kho Chung) Operations
// ============================================================

function syncSharedAvailability(data) {
    if (!Array.isArray(data.shared_products) || !data.shared_products.length) return;
    const productsById = new Map((data.products || []).map((p) => [p.id, p]));
    for (const sp of data.shared_products) {
        if (sp.status !== 'active') continue;
        const p = productsById.get(sp.sourceProductId);
        if (!p) {
            sp.availability = 'out_of_stock';
            sp.imeis = [];
            sp.imeiDetails = {};
            continue;
        }
        const minStock = Number(p.minStock) || 0;
        const stock = p.status === 'active' ? Number(p.stock) || 0 : 0;
        sp.availability = stock > minStock ? 'in_stock' : stock > 0 ? 'low_stock' : 'out_of_stock';
        sp.name = p.name;
        sp.price = Number(p.price) || 0;
        sp.category = p.category || '';
        sp.unit = p.unit || '';
        sp.barcode = p.barcode || '';
        sp.images = Array.isArray(p.images) ? p.images : [];
        sp.videoUrl = p.videoUrl || '';
        sp.condition = p.condition || 'new';
        sp.conditionDetail = p.conditionDetail || '';
        sp.description = p.description || '';
        sp.imeis = stock > 0 && p.hasImei ? [...(p.imeis || [])] : [];
        sp.imeiDetails = sharedDeviceDetails({ imeis: sp.imeis, imeiDetails: p.imeiDetails });
        sp.lastSyncAt = new Date().toISOString();
    }
}

function shareProduct(data, user, input) {
    requirePermission(user, 'products');
    if (!input.productId || typeof input.productId !== 'string')
        fail('Chưa chọn sản phẩm cần chia sẻ.');
    const p = (data.products || []).find((pr) => pr.id === input.productId);
    if (!p) fail('Không tìm thấy sản phẩm.');
    if (p.status !== 'active') fail('Chỉ chia sẻ sản phẩm đang kinh doanh.');
    const br = branchOf(p);
    if (!allowedBranches(user, data).includes(br))
        fail('Không có quyền chia sẻ sản phẩm ở chi nhánh khác.', 403);

    if (!Array.isArray(data.shared_products)) data.shared_products = [];
    const existing = data.shared_products.find(
        (sp) => sp.sourceProductId === p.id && sp.status === 'active'
    );
    if (existing) {
        if (existing.ownerUserId !== user.id && user.role !== 'admin')
            fail('Chỉ chủ sở hữu hoặc quản trị viên mới có thể cập nhật sản phẩm.', 403);
        if (input.wholesalePrice !== undefined)
            existing.wholesalePrice = amount(input.wholesalePrice, 'wholesalePrice');
        if (input.minOrderQty !== undefined)
            existing.minOrderQty = quantity(input.minOrderQty, 'minOrderQty');
        if (input.note !== undefined) existing.note = String(input.note).slice(0, 500);
        existing.images = Array.isArray(p.images) ? p.images : [];
        existing.videoUrl = p.videoUrl || '';
        existing.condition = p.condition || 'new';
        existing.conditionDetail = p.conditionDetail || '';
        existing.description = p.description || '';
        existing.imeiDetails = sharedDeviceDetails(p);
        existing.lastSyncAt = new Date().toISOString();
        return existing;
    }

    const ts = timestamp();
    const minStock = Number(p.minStock) || 0;
    const stock = Number(p.stock) || 0;
    const availability = stock > minStock ? 'in_stock' : stock > 0 ? 'low_stock' : 'out_of_stock';
    const id = code(data, 'SKC');
    const branchInfo = (data.branches || []).find((b) => b.name === br);
    const ownerPhone = branchInfo?.phone || user.phone || '';

    const shared = {
        id,
        sourceProductId: p.id,
        ownerUserId: user.id,
        ownerBranch: br,
        ownerName: user.name || user.username || 'Đối tác',
        ownerPhone,
        code: p.code,
        name: p.name,
        category: p.category || '',
        price: Number(p.price) || 0,
        unit: p.unit || '',
        barcode: p.barcode || '',
        availability,
        minOrderQty:
            input.minOrderQty !== undefined ? quantity(input.minOrderQty, 'minOrderQty') : 1,
        wholesalePrice:
            input.wholesalePrice !== undefined
                ? amount(input.wholesalePrice, 'wholesalePrice')
                : Number(p.price) || 0,
        note: input.note ? String(input.note).slice(0, 500) : '',
        images: Array.isArray(p.images) ? p.images : [],
        videoUrl: p.videoUrl || '',
        condition: p.condition || 'new',
        conditionDetail: p.conditionDetail || '',
        description: p.description || '',
        imeiDetails: sharedDeviceDetails(p),
        sharedAt: ts.createdAt,
        lastSyncAt: ts.createdAt,
        status: 'active'
    };
    data.shared_products.unshift(shared);
    return shared;
}

function unshareProduct(data, user, input) {
    requirePermission(user, 'products');
    if (!input.sharedProductId || typeof input.sharedProductId !== 'string')
        fail('Chưa chọn sản phẩm cần gỡ.');
    if (!Array.isArray(data.shared_products)) data.shared_products = [];
    const sp = data.shared_products.find((s) => s.id === input.sharedProductId);
    if (!sp) fail('Không tìm thấy sản phẩm kho chung.');
    if (!allowedBranches(user, data).includes(sp.ownerBranch))
        fail('Không có quyền thao tác sản phẩm ở chi nhánh khác.', 403);
    if (sp.ownerUserId !== user.id && user.role !== 'admin')
        fail('Chỉ chủ sở hữu hoặc quản trị viên mới có thể gỡ sản phẩm.', 403);
    sp.status = 'removed';
    return { removed: true, id: sp.id };
}

function updateSharedProduct(data, user, input) {
    requirePermission(user, 'products');
    if (!input.sharedProductId || typeof input.sharedProductId !== 'string')
        fail('Chưa chọn sản phẩm cần cập nhật.');
    if (!Array.isArray(data.shared_products)) data.shared_products = [];
    const sp = data.shared_products.find((s) => s.id === input.sharedProductId);
    if (!sp) fail('Không tìm thấy sản phẩm kho chung.');
    if (sp.status !== 'active') fail('Sản phẩm kho chung không còn hoạt động.', 409);
    if (!allowedBranches(user, data).includes(sp.ownerBranch))
        fail('Không có quyền thao tác sản phẩm ở chi nhánh khác.', 403);
    if (sp.ownerUserId !== user.id && user.role !== 'admin')
        fail('Chỉ chủ sở hữu hoặc quản trị viên mới có thể cập nhật sản phẩm.', 403);
    if (input.wholesalePrice !== undefined)
        sp.wholesalePrice = amount(input.wholesalePrice, 'wholesalePrice');
    if (input.minOrderQty !== undefined)
        sp.minOrderQty = quantity(input.minOrderQty, 'minOrderQty');
    if (input.note !== undefined) sp.note = String(input.note).slice(0, 500);
    sp.lastSyncAt = new Date().toISOString();
    return sp;
}

// ============================================================
// Delivery (Bán giao hàng) — giữ hàng khi xác nhận, xuất kho khi bàn giao.
// ============================================================

const DELIVERY_FIELDS = [
    'senderName',
    'senderPhone',
    'senderAddress',
    'senderProvinceId',
    'senderDistrictId',
    'senderWardId',
    'receiverName',
    'receiverPhone',
    'receiverAddress',
    'receiverProvinceId',
    'receiverDistrictId',
    'receiverWardId',
    'service',
    'serviceAdd',
    'paymentType',
    'weightGram',
    'productType',
    'note',
    'prepaid',
    'carrierFee',
    'shippingFeeToCustomer'
];

function text(value, max) {
    return typeof value === 'string' ? value.slice(0, max) : '';
}

function appendDeliveryHistory(data, order, statusCode, statusName, note = '') {
    if (!Array.isArray(data.delivery_status_history)) data.delivery_status_history = [];
    const now = new Date().toISOString();
    const uid = Math.random().toString(36).slice(2, 6);
    data.delivery_status_history.unshift({
        id: `DH-${order.id}-${statusCode}-${Date.now()}-${uid}`,
        deliveryId: order.id,
        orderNumber: order.shipmentCode || order.code || order.id,
        statusCode,
        statusName: text(statusName, 200),
        statusDate: now,
        reasonCode: null,
        note: text(note, 500),
        receivedAt: now,
        processedAt: now
    });
}

function deliveryOrder(data, user, input, feePayments = null) {
    requirePermission(user, 'shipping');
    const br = branch(data, user, input.branch);
    const invoiceId = text(input.invoiceId, 200);
    if (!invoiceId) fail('Thiếu hóa đơn bán giao hàng.');
    const inv = data.invoices.find((i) => i.id === invoiceId || i.code === invoiceId);
    if (!inv) fail('Không tìm thấy hóa đơn.');
    if (branchOf(inv) !== br) fail('Hóa đơn thuộc chi nhánh khác.', 403);
    if (!inv.cod) fail('Hóa đơn không phải đơn giao hàng.');
    if (inv.status === 'cancelled' || inv.hasReturned || inv.returnedTotal > 0)
        fail('Không thể giao hóa đơn đã hủy hoặc trả hàng.', 409);
    const exists = data.delivery_orders.find(
        (o) => o.invoiceId === inv.id && o.status !== 'cancelled'
    );
    if (exists) fail('Đơn giao hàng đã tồn tại cho hóa đơn này.', 409);

    const carrierType = input.carrierType === 'self' ? 'self' : 'viettelpost';
    if (input.carrierType !== undefined && !['viettelpost', 'self'].includes(input.carrierType))
        fail('Hình thức vận chuyển không hợp lệ.');
    // Đơn Viettel Post do cửa hàng tự tạo trên web VTP rồi nhập mã vào NKiot.
    const manualShipment = carrierType === 'viettelpost' && Boolean(input.manualShipment);
    const shipmentCodeInput = text(input.shipmentCode, 100).trim();
    if (manualShipment && !shipmentCodeInput) fail('Vui lòng nhập mã vận đơn Viettel Post.');
    if (
        shipmentCodeInput &&
        (data.delivery_orders || []).some(
            (o) => o.shipmentCode === shipmentCodeInput && o.status !== 'cancelled'
        )
    )
        fail('Mã vận đơn đã dùng cho đơn giao hàng khác.', 409);

    let paymentType = Number(input.paymentType || (carrierType === 'self' ? 3 : 1));
    if (![1, 2, 3, 4].includes(paymentType)) fail('Loại vận đơn không hợp lệ.');
    const receiverPhone = text(input.receiverPhone, 200).trim();
    if (!/^[0-9+ -]{6,40}$/.test(receiverPhone)) fail('Số điện thoại người nhận không hợp lệ.');
    const receiverName = text(input.receiverName, 200).trim();
    const weight = Number(input.weightGram ?? 0);
    if (!Number.isSafeInteger(weight) || weight < 0 || weight > 1000000)
        fail('Trọng lượng không hợp lệ.');

    const productTotal = amount(inv.total, 'Tiền hàng');
    const shippingFeeToCustomer = amount(input.shippingFeeToCustomer ?? 0, 'Phí giao thu khách');
    const shippingPrepaid = amount(input.shippingPrepaid ?? 0, 'Phí giao trả trước');
    if (shippingPrepaid > shippingFeeToCustomer)
        fail('Phí giao trả trước vượt phí giao thu khách.');
    const prepaid = amount(inv.paid + shippingPrepaid, 'Tiền đã nhận trước');
    const codRequested = Math.max(0, productTotal + shippingFeeToCustomer - prepaid);
    if (carrierType === 'viettelpost' && codRequested > 0 && paymentType === 1) paymentType = 3;
    const carrierFee = amount(input.carrierFee ?? 0, 'Cước vận chuyển');
    const carrierName =
        carrierType === 'self'
            ? text(input.carrierName, 120).trim() || 'Tự giao hàng'
            : 'Viettel Post';

    // Thông tin người gửi ưu tiên tham số truyền vào, nếu trống thì lấy từ chi nhánh đang bán.
    // Viettel Post bắt buộc SENDER_ADDRESS; tránh để trống gây lỗi "Sender address is required".
    const branchRecord = data.branches.find((b) => b.name === br || b.code === br);
    const senderName = text(input.senderName, 200) || branchRecord?.name || '';
    const senderPhone = text(input.senderPhone, 40) || branchRecord?.phone || '';
    const senderAddress = text(input.senderAddress, 200) || branchRecord?.address || '';

    const now = new Date().toISOString();
    const id = code(data, 'GH');
    const codStatus = codRequested === 0 ? 'settled' : prepaid > 0 ? 'partial_prepaid' : 'unpaid';
    const record = {
        id,
        code: id,
        invoiceId: inv.id,
        invoiceCode: inv.code,
        branch: br,
        carrierType,
        carrierName,
        shipperName: carrierType === 'self' ? text(input.shipperName, 120).trim() : '',
        shipperPhone: carrierType === 'self' ? text(input.shipperPhone, 40).trim() : '',
        orderNumber: '',
        senderName,
        senderPhone,
        senderAddress,
        senderProvinceId: text(input.senderProvinceId, 40),
        senderDistrictId: text(input.senderDistrictId, 40),
        senderWardId: text(input.senderWardId, 40),
        receiverName,
        receiverPhone,
        receiverAddress: text(input.receiverAddress, 200),
        receiverProvinceId: text(input.receiverProvinceId, 40),
        receiverDistrictId: text(input.receiverDistrictId, 40),
        receiverWardId: text(input.receiverWardId, 40),
        service: text(input.service, 40),
        serviceAdd: text(input.serviceAdd, 40),
        paymentType,
        weightGram: weight,
        productType: input.productType === 'TH' ? 'TH' : 'HH',
        note: text(input.note, 200),
        productTotal,
        prepaid,
        shippingPrepaid,
        codRequested,
        carrierFee,
        shippingFeeToCustomer,
        codStatus,
        shipmentReference: id,
        shipmentCode: carrierType === 'self' || manualShipment ? shipmentCodeInput : '',
        manualShipment: manualShipment || undefined,
        vtpVerified: manualShipment ? false : undefined,
        printCode: '',
        printExpiresAt: null,
        status: 'confirmed',
        createdAt: now,
        updatedAt: now,
        cancelledAt: null,
        items: inv.items.map((item) => ({
            code: item.code,
            name: item.name,
            qty: item.qty,
            price: item.price,
            total: item.total,
            ...(item.imeiPrices ? { imeiPrices: { ...item.imeiPrices } } : {}),
            imeis: Array.isArray(item.imeis) ? item.imeis : [],
            note: item.note || ''
        })),
        heldItems: inv.items.map((item) => ({
            code: item.code,
            qty: item.qty,
            imeis: Array.isArray(item.imeis) ? item.imeis : []
        }))
    };
    inv.channel = 'delivery';
    inv.deliveryId = id;
    inv.deliveryCode = id;
    data.delivery_orders.unshift(record);

    if (shippingPrepaid > 0) {
        const parts = feePayments ?? [
            {
                method: paymentMethod(input.shippingPrepaidMethod || 'transfer'),
                amount: shippingPrepaid
            }
        ];
        if (parts.length === 1) record.shippingPrepaidMethod = parts[0].method;
        else record.shippingPayments = parts;
        for (const part of parts)
            voucher(data, {
                type: 'thu',
                category: 'Thu phí giao hàng',
                value: part.amount,
                time: feePayments ? { time: inv.time, createdAt: inv.createdAt } : undefined,
                person: receiverName || inv.customer || 'Khách giao hàng',
                method: part.method,
                branch: br,
                invoiceId: inv.id,
                customerId: inv.customerId,
                note: `Thu trước phí giao hàng đơn ${id} (${inv.code})`
            });
    }

    if (!Array.isArray(data.delivery_tasks)) data.delivery_tasks = [];
    // Đơn nhập tay đã có sẵn mã vận đơn nên không tạo tác vụ tạo đơn.
    if (carrierType === 'viettelpost' && !manualShipment) {
        data.delivery_tasks.unshift({
            id: `VTP-${id}`,
            deliveryId: id,
            action: 'create_order',
            payload: '{}',
            attempt: 0,
            nextAttemptAt: Date.now(),
            status: 'pending',
            lastError: '',
            createdAt: now,
            updatedAt: now
        });
    }
    if (!Array.isArray(data.delivery_cod_records)) data.delivery_cod_records = [];
    data.delivery_cod_records.unshift({
        id: `COD-${id}`,
        deliveryId: id,
        codRequested,
        codCollected: 0,
        carrierFee,
        settlementAmount: 0,
        status: codStatus,
        settledAt: codRequested === 0 ? now : null,
        note: '',
        createdAt: now,
        updatedAt: now
    });

    appendDeliveryHistory(
        data,
        record,
        100,
        manualShipment
            ? `Nhập mã vận đơn Viettel Post ${shipmentCodeInput} (tạo ngoài hệ thống)`
            : carrierType === 'self'
              ? `Khởi tạo đơn giao (${carrierName})`
              : 'Khởi tạo đơn giao hàng Viettel Post',
        record.note
    );

    recordActivity(data, {
        type: 'delivery',
        title: user.name || 'Nhân viên giao vận',
        action: `Lập đơn giao hàng ${id} (${carrierName}) cho hóa đơn ${inv.code}`,
        val: productTotal,
        branch: br
    });
    return record;
}

function deliverySale(data, user, input) {
    requirePermission(user, 'shipping');
    const br = branch(data, user, input.branch);
    const receiverName = text(input.receiverName, 200).trim();
    if (!receiverName) fail('Vui lòng nhập họ tên người nhận.');
    const receiverPhone = text(input.receiverPhone, 200).trim();
    if (!/^[0-9+ -]{6,40}$/.test(receiverPhone)) fail('Số điện thoại người nhận không hợp lệ.');
    const receiverAddress = text(input.receiverAddress, 200).trim();
    if (!receiverAddress) fail('Vui lòng nhập địa chỉ giao hàng.');

    const shippingFeeToCustomer = amount(input.shippingFeeToCustomer ?? 0, 'Phí giao thu khách');
    const rawDiscount = amount(input.discount ?? 0, 'Giảm giá');
    if (!Array.isArray(input.items) || !input.items.length) fail('Giỏ hàng trống.');

    const split = Array.isArray(input.payments) && input.payments.length > 0;
    const given = split ? 0 : amount(input.given ?? input.prepaid ?? 0, 'Tiền trả trước');
    const upfrontMethod = split ? 'transfer' : paymentMethod(input.paymentMethod || 'transfer');

    const inv = sale(
        data,
        user,
        {
            branch: br,
            items: input.items,
            customerId: input.customerId || null,
            discount: rawDiscount,
            given,
            paymentMethod: upfrontMethod,
            payments: Array.isArray(input.payments) ? input.payments : undefined,
            note: input.orderNote !== undefined ? text(input.orderNote, 5000) : input.note || '',
            cod: true,
            time: input.time
        },
        {
            permission: 'shipping',
            cod: true,
            channel: 'delivery',
            receiverCustomerName: receiverName,
            receiverPhone
        }
    );

    const feePayments = [];
    let goodsLeft = inv.paid,
        shippingPrepaid = 0;
    const tender = split
        ? orderedTender(input.payments)
        : [{ amount: given, method: upfrontMethod }];
    for (const part of tender) {
        const goods = Math.min(goodsLeft, part.amount);
        goodsLeft -= goods;
        const fee = Math.min(shippingFeeToCustomer - shippingPrepaid, part.amount - goods);
        if (fee) feePayments.push({ method: part.method, amount: fee });
        shippingPrepaid += fee;
        if (shippingPrepaid === shippingFeeToCustomer) break;
    }
    const delivery = deliveryOrder(
        data,
        user,
        {
            ...input,
            branch: br,
            invoiceId: inv.id,
            receiverName,
            receiverPhone,
            receiverAddress,
            shippingFeeToCustomer,
            shippingPrepaid,
            note: text(input.deliveryNote ?? input.note ?? '', 200)
        },
        feePayments
    );

    return { invoice: inv, delivery };
}

function cancelDeliveryOrder(data, user, input, internal = false) {
    requirePermission(user, 'shipping');
    const id = text(input.id, 200);
    const order = (data.delivery_orders || []).find((o) => o.id === id || o.code === id);
    if (!order) fail('Không tìm thấy đơn giao hàng.');
    branch(data, user, order.branch);
    if (order.status === 'cancelled') fail('Đơn giao hàng đã hủy.', 409);
    // Đơn Viettel Post đã gửi sang hãng phải hủy qua hãng trước; chỉ webhook/đối soát nội bộ
    // (internal) mới được hủy trực tiếp để đảo kho/tiền khi hãng xác nhận đã hủy.
    if (
        !internal &&
        (data.delivery_tasks || []).some(
            (t) =>
                t.deliveryId === order.id &&
                t.action === 'create_order' &&
                (['running', 'unknown'].includes(t.status) ||
                    (t.status === 'pending' && t.attempt > 0))
        )
    )
        fail(
            'Viettel Post đang xử lý hoặc chưa rõ kết quả tạo vận đơn. Kiểm tra với hãng trước khi hủy.',
            409
        );
    if (
        !internal &&
        order.carrierType === 'viettelpost' &&
        (order.status === 'submitted' ||
            (order.shipmentCode && (!order.manualShipment || order.vtpVerified)))
    )
        fail('Đơn đã gửi sang Viettel Post. Hãy hủy qua hãng vận chuyển trước.', 409);
    if (!['confirmed', 'submitted'].includes(order.status))
        fail('Đơn đã bàn giao/đang vận chuyển; dùng nghiệp vụ hoàn hàng.', 409);

    const now = new Date().toISOString();
    order.status = 'cancelled';
    order.codStatus = 'cancelled';
    order.cancelledAt = now;
    order.updatedAt = now;

    for (const task of data.delivery_tasks || []) {
        if (task.deliveryId === order.id && ['pending', 'unknown'].includes(task.status)) {
            task.status = 'cancelled';
            task.updatedAt = now;
        }
    }
    for (const codRec of data.delivery_cod_records || []) {
        if (codRec.deliveryId === order.id && codRec.status !== 'settled') {
            codRec.status = 'cancelled';
            codRec.updatedAt = now;
        }
    }

    const inv = (data.invoices || []).find(
        (i) => i.id === order.invoiceId || i.code === order.invoiceCode
    );
    if (inv && inv.status !== 'cancelled') {
        const reason = text(input.reason, 500) || `Hủy đơn giao hàng ${order.code}`;
        returnGoods(
            data,
            user,
            { invoiceId: inv.id, reason, refundMethod: input.refundMethod },
            true,
            true
        );
    }
    if (order.shippingPrepaid > 0) {
        const feeReceipt = data.cashbook.find(
            (c) => c.invoiceId === order.invoiceId && c.category === 'Thu phí giao hàng'
        );
        const originalMethod = ['cash', 'transfer', 'card'].find(
            (m) => methodLabel(m) === feeReceipt?.method
        );
        const parts =
            !input.refundMethod && order.shippingPayments?.length
                ? order.shippingPayments
                : [
                      {
                          amount: order.shippingPrepaid,
                          method:
                              input.refundMethod ||
                              order.shippingPrepaidMethod ||
                              originalMethod ||
                              'transfer'
                      }
                  ];
        if (parts.reduce((sum, part) => sum + amount(part.amount), 0) !== order.shippingPrepaid)
            fail('Phí giao trả trước không khớp, cần đối soát trước khi hủy đơn.');
        for (const part of parts)
            voucher(data, {
                type: 'chi',
                category: 'Hoàn phí giao hàng',
                value: part.amount,
                person: order.receiverName || inv?.customer || 'Khách giao hàng',
                method: paymentMethod(part.method),
                branch: order.branch,
                invoiceId: order.invoiceId,
                customerId: inv?.customerId,
                note: `Hoàn phí giao trả trước do hủy đơn ${order.code}`
            });
    }

    appendDeliveryHistory(
        data,
        order,
        107,
        'Đã hủy đơn giao hàng trước bàn giao',
        text(input.reason, 200)
    );
    recordActivity(data, {
        type: 'delivery',
        title: user.name || 'Nhân viên giao vận',
        action: `Hủy đơn giao hàng ${order.code} (đã hoàn kho)`,
        branch: order.branch
    });
    return order;
}

function updateDeliveryOrderStatus(data, user, input) {
    requirePermission(user, 'shipping');
    const id = text(input.id, 200);
    const order = (data.delivery_orders || []).find((o) => o.id === id || o.code === id);
    if (!order) fail('Không tìm thấy đơn giao hàng.');
    branch(data, user, order.branch);
    if (['cancelled', 'returned'].includes(order.status))
        fail('Đơn giao hàng đã kết thúc, không thể chuyển trạng thái.', 409);

    const nextStatus = text(input.status, 40);
    if (order.returnRequestId) fail('Hãy xử lý yêu cầu chuyển hoàn qua Viettel Post trước.', 409);
    // Máy trạng thái chặt: không cho nhảy bước, không cho lùi trạng thái cuối.
    const allowedTransitions = {
        confirmed: ['handed_over'],
        submitted: ['handed_over'],
        handed_over: ['delivered', 'returning'],
        delivered: [],
        returning: [],
        returned: [],
        cancelled: []
    };
    if (!(allowedTransitions[order.status] || []).includes(nextStatus))
        fail(`Không thể chuyển đơn từ trạng thái hiện tại sang "${nextStatus}".`, 409);

    const now = new Date().toISOString();
    order.status = nextStatus;
    order.updatedAt = now;
    if (input.shipperName !== undefined) order.shipperName = text(input.shipperName, 120).trim();
    if (input.shipperPhone !== undefined) order.shipperPhone = text(input.shipperPhone, 40).trim();
    if (input.shipmentCode !== undefined && text(input.shipmentCode, 100).trim()) {
        const nextCode = text(input.shipmentCode, 100).trim();
        if (nextCode !== order.shipmentCode) {
            if (order.carrierType === 'viettelpost' && order.shipmentCode && !order.manualShipment)
                fail('Không thể đổi mã vận đơn do Viettel Post cấp.', 409);
            const dup = (data.delivery_orders || []).some(
                (o) => o.id !== order.id && o.status !== 'cancelled' && o.shipmentCode === nextCode
            );
            if (dup) fail(`Mã vận đơn ${nextCode} đã dùng cho đơn giao hàng khác.`, 409);
            order.shipmentCode = nextCode;
        }
    }

    const metaMap = {
        handed_over: { code: 200, label: 'Đã bàn giao kiện hàng đi giao' },
        delivered: { code: 501, label: 'Giao hàng thành công cho người nhận' },
        returning: { code: 504, label: 'Đơn đang chuyển hoàn về cửa hàng' }
    };
    const meta = metaMap[nextStatus];
    appendDeliveryHistory(data, order, meta.code, meta.label, text(input.note, 200));
    recordActivity(data, {
        type: 'delivery',
        title: user.name || 'Nhân viên giao vận',
        action: `${meta.label}: ${order.code}`,
        branch: order.branch
    });
    return order;
}

function returnDeliveryOrder(data, user, input) {
    requirePermission(user, 'shipping');
    const id = text(input.id, 200);
    const order = (data.delivery_orders || []).find((o) => o.id === id || o.code === id);
    if (!order) fail('Không tìm thấy đơn giao hàng.');
    branch(data, user, order.branch);
    if (order.status === 'cancelled') fail('Đơn giao hàng đã hủy.', 409);
    if (order.status === 'returned') fail('Đơn giao hàng đã nhận hoàn kho trước đó.', 409);
    if (order.returnRequestId) fail('Chờ hãng xác nhận chuyển hoàn trước khi nhập kho.', 409);
    if (!['handed_over', 'returning', 'delivered'].includes(order.status))
        fail('Đơn chưa bàn giao; hãy dùng chức năng Hủy đơn.', 409);

    const inv = (data.invoices || []).find(
        (i) => i.id === order.invoiceId || i.code === order.invoiceCode
    );
    if (!inv) fail('Không tìm thấy hóa đơn gốc của đơn giao hàng.');
    const prevReturns = previousReturns(data, inv);
    const returnedMap = new Map();
    for (const r of prevReturns) {
        for (const it of r.items || []) {
            returnedMap.set(it.code, (returnedMap.get(it.code) || 0) + it.qty);
        }
    }
    const remainingItems = (inv.items || [])
        .map((it) => {
            const left = it.qty - (returnedMap.get(it.code) || 0);
            if (left <= 0) return null;
            const priorSerials = prevReturns.flatMap((r) =>
                (r.items || []).filter((x) => x.code === it.code).flatMap((x) => x.imeis || [])
            );
            const availImeis = Array.isArray(it.imeis)
                ? it.imeis.filter((s) => !priorSerials.includes(s)).slice(0, left)
                : undefined;
            return { code: it.code, qty: left, imeis: availImeis };
        })
        .filter(Boolean);

    if (remainingItems.length > 0 && inv.status !== 'cancelled') {
        const reason = text(input.reason, 500) || `Nhận hàng hoàn từ vận đơn ${order.code}`;
        returnGoods(
            data,
            user,
            { invoiceId: inv.id, items: remainingItems, reason, refundMethod: input.refundMethod },
            false,
            true
        );
    }

    const now = new Date().toISOString();
    order.status = 'returned';
    order.returnedAt = now;
    order.updatedAt = now;
    if (order.codStatus !== 'settled') order.codStatus = 'cancelled';
    for (const codRec of data.delivery_cod_records || []) {
        if (codRec.deliveryId === order.id && codRec.status !== 'settled') {
            codRec.status = 'cancelled';
            codRec.updatedAt = now;
        }
    }

    appendDeliveryHistory(
        data,
        order,
        504,
        'Cửa hàng đã nhận và nhập kho hàng hoàn',
        text(input.reason, 200)
    );
    recordActivity(data, {
        type: 'delivery',
        title: user.name || 'Nhân viên giao vận',
        action: `Nhận hàng hoàn vận đơn ${order.code} (đã nhập lại kho)`,
        branch: order.branch
    });
    return order;
}

function settleDeliveryCodOrder(data, user, input) {
    requirePermission(user, 'shipping');
    const id = text(input.id, 200);
    const order = (data.delivery_orders || []).find((o) => o.id === id || o.code === id);
    if (!order) fail('Không tìm thấy đơn giao hàng.');
    branch(data, user, order.branch);
    if (['cancelled', 'returned'].includes(order.status))
        fail('Không thể đối soát COD cho đơn đã hủy hoặc đã hoàn.', 409);
    if (!['handed_over', 'delivered'].includes(order.status))
        fail('Chỉ đối soát COD khi đơn đã bàn giao đi giao.', 409);
    if (order.codRequested <= 0) fail('Đơn giao hàng này không có tiền thu hộ COD.', 409);

    const codRec = (data.delivery_cod_records || []).find((c) => c.deliveryId === order.id);
    if (order.codStatus === 'settled' || codRec?.status === 'settled')
        fail('Đơn giao hàng đã được đối soát COD trước đó.', 409);
    if (order.returnRequestId) fail('Đơn đang chờ xử lý yêu cầu chuyển hoàn.', 409);
    const carrier = order.carrierType !== 'self';
    const disputed =
        order.codStatus === 'disputed' ||
        codRec?.status === 'disputed' ||
        (carrier && codRec?.codCollected > 0 && codRec.codCollected !== order.codRequested);
    const reason = text(input.resolutionReason, 200).trim();
    if (
        disputed &&
        (user.role !== 'admin' || !reason || input.reportedAmount !== codRec?.codCollected)
    )
        fail(
            'COD chênh lệch. Quản trị viên cần kiểm tra số hãng báo và ghi lý do trước khi đối soát.',
            409
        );
    const inv = (data.invoices || []).find(
        (i) => i.id === order.invoiceId || i.code === order.invoiceCode
    );
    if (
        !inv ||
        inv.status === 'cancelled' ||
        !codRec ||
        codRec.status === 'cancelled' ||
        codRec.codRequested !== order.codRequested ||
        !hasInvoiceAmounts(inv)
    )
        fail('Hóa đơn hoặc bản ghi COD không khớp. Cần đối chiếu trước khi thu.', 409);
    const goodsDue = Math.max(0, inv.total - (inv.returnedTotal || 0) - inv.paid);
    const feeDue = Math.max(0, (order.shippingFeeToCustomer || 0) - (order.shippingPrepaid || 0));
    if (goodsDue + feeDue !== order.codRequested)
        fail(
            'COD không khớp tiền hàng và phí giao còn phải thu. Cần đối chiếu trước khi thu.',
            409
        );

    const settledAmount =
        input.settlementAmount !== undefined
            ? amount(input.settlementAmount, 'Tiền đối soát COD')
            : amount(order.codRequested, 'Tiền thu hộ COD');
    if (settledAmount <= 0) fail('Số tiền đối soát phải lớn hơn 0.');
    if (settledAmount !== order.codRequested)
        fail('Số tiền đối soát phải bằng số tiền COD cần thu. Kiểm tra lại vận đơn.');
    const method = paymentMethod(input.method || 'transfer');
    const now = new Date().toISOString();

    if (codRec) {
        if (!carrier) codRec.codCollected = settledAmount;
        codRec.settlementAmount = settledAmount;
        codRec.status = 'settled';
        codRec.settledAt = now;
        const resolution = disputed
            ? `Xử lý lệch COD (${user.id}): ${reason}`
            : text(input.note, 200);
        codRec.note = [codRec.note, resolution].filter(Boolean).join(' — ');
        if (disputed)
            order.codResolution = {
                reportedAmount: codRec.codCollected,
                settledAmount,
                reason,
                userId: user.id,
                time: now
            };
        codRec.updatedAt = now;
    }
    order.codStatus = 'settled';
    order.codSettledAt = now;
    if (order.status === 'handed_over') order.status = 'delivered';
    order.updatedAt = now;

    if (goodsDue > 0) {
        inv.paid = amount(inv.paid + goodsDue);
        inv.redPaid = false;
        if (!Array.isArray(inv.payments)) inv.payments = [];
        inv.payments.push({ amount: goodsDue, method, ...timestamp() });
    }

    voucher(data, {
        type: 'thu',
        category: 'Thu hộ COD',
        value: settledAmount,
        person: order.receiverName || inv?.customer || 'Khách giao hàng',
        method,
        branch: order.branch,
        invoiceId: order.invoiceId,
        customerId: inv?.customerId,
        note:
            text(input.note, 200) ||
            `Đối soát thu hộ COD vận đơn ${order.code}${order.shipmentCode ? ` (${order.shipmentCode})` : ''}`
    });

    appendDeliveryHistory(
        data,
        order,
        600,
        `Đã đối soát COD: ${settledAmount.toLocaleString('vi-VN')} đ (${methodLabel(method)})`,
        disputed
            ? `Hãng báo ${codRec.codCollected}đ. ${user.name || user.id}: ${reason}`
            : text(input.note, 200)
    );
    recordActivity(data, {
        type: 'delivery',
        title: user.name || 'Thu ngân',
        action: `Đối soát COD vận đơn ${order.code}`,
        val: settledAmount,
        branch: order.branch
    });
    return order;
}

// Đổi hàng với khách: trả lại món đã mua, lấy món khác, bù phần chênh lệch.
// Chạy toàn bộ trong một transaction: gọi returnGoods và sale nội bộ, nếu bước sau
// thất bại thì toàn bộ bị rollback nên không thể lệch kho/công nợ.
//
// Quy ước tiền: hàng trả có giá trị `returnValue`. Chứng từ thay thế chỉ ghi nhận phần
// chênh lệch (`net`) vào quỹ; phần còn lại là cấn trừ nên không sinh phiếu thu/chi ảo.
function exchangeSale(data, user, input) {
    requirePermission(user, 'invoices');
    const inv = data.invoices.find((i) => i.id === input.invoiceId || i.code === input.invoiceId);
    if (!inv) fail('Không tìm thấy hóa đơn để đổi hàng.');
    branch(data, user, branchOf(inv));
    if (inv.status === 'cancelled') fail('Hóa đơn đã hủy; không đổi hàng được.', 409);
    if (!Array.isArray(input.returnItems) || !input.returnItems.length)
        fail('Chọn ít nhất một sản phẩm khách trả lại.');
    if (!Array.isArray(input.exchangeItems) || !input.exchangeItems.length)
        fail('Chọn ít nhất một sản phẩm khách đổi lấy.');

    const br = branchOf(inv);
    const method = paymentMethod(input.method || 'cash');
    const cust = customerFor(data, inv);

    // 1. Trả lại hàng cũ: hoàn kho, giảm nợ nhưng KHÔNG xuất quỹ (sẽ cấn trừ bên dưới).
    const ret = returnGoods(
        data,
        user,
        {
            invoiceId: inv.id,
            items: input.returnItems,
            refundMethod: method,
            reason: (input.reason || 'Đổi hàng').slice(0, 500)
        },
        false,
        false,
        { settleInCash: false }
    );

    // 2. Bán hàng mới: trừ kho. Chưa thu tiền và chưa cộng nợ; chốt ở bước 3 để tránh lệch.
    const newInv = sale(
        data,
        user,
        {
            branch: br,
            items: input.exchangeItems,
            customerId: cust?.id || undefined,
            discount: 0,
            given: 0,
            paymentMethod: method,
            note: `Đổi hàng từ ${inv.code}`
        },
        {
            permission: 'invoices',
            channel: inv.channel === 'delivery' ? 'delivery' : 'counter',
            exchange: true,
            deferDebt: true
        }
    );

    const returnValue = amount(ret.returnValue ?? 0);
    const exchangeValue = amount(newInv.total);
    // `net` là chênh lệch giá trị hàng. Tiền thật thì khác: chỉ phần khách đã trả cho món trả
    // (`cashRefund`) mới cấn được; phần giảm nợ chỉ xóa nợ cũ, không phải tiền.
    const paidForReturn = amount(ret.cashRefund || 0);
    const net = exchangeValue - returnValue;
    const credit = Math.min(paidForReturn, exchangeValue);
    const cashIn = Math.max(0, net); // khách đổi lên: thu thêm đúng phần chênh lệch
    const cashOut = Math.max(0, paidForReturn - exchangeValue); // chỉ hoàn phần đã thực trả
    const unpaid = exchangeValue - credit - cashIn;
    if (unpaid > 0 && !cust)
        fail('Hóa đơn gốc chưa thu đủ; chọn khách hàng để ghi nợ phần còn lại khi đổi hàng.');

    // 3. Cấn trừ vào hóa đơn mới; chỉ tiền thật mới đi qua quỹ.
    if (!Array.isArray(newInv.payments)) newInv.payments = [];
    if (credit > 0)
        newInv.payments.push({
            amount: credit,
            method,
            exchangeId: ret.code,
            note: `Cấn trừ hàng trả ${ret.code}`,
            ...timestamp()
        });
    if (cashIn > 0) {
        newInv.payments.push({ amount: cashIn, method, ...timestamp() });
        voucher(data, {
            type: 'thu',
            category: 'Thu bù đổi hàng',
            value: cashIn,
            person: inv.customer,
            method,
            branch: br,
            invoiceId: newInv.id,
            customerId: cust?.id,
            note: `Thu thêm đổi hàng ${newInv.code} (từ ${inv.code})`
        });
    }
    if (cashOut > 0)
        voucher(data, {
            type: 'chi',
            category: 'Hoàn tiền đổi hàng',
            value: cashOut,
            person: inv.customer,
            method,
            branch: br,
            invoiceId: newInv.id,
            customerId: cust?.id,
            note: `Hoàn thêm đổi hàng ${newInv.code} (từ ${inv.code})`
        });
    newInv.paid = amount(credit + cashIn);
    newInv.redPaid = unpaid > 0;
    newInv.paymentMethod = method;

    // returnGoods đã trừ phần giảm nợ; sale (deferDebt) chưa cộng nợ → chỉ cộng phần còn thiếu.
    if (cust) cust.debt = amount(cust.debt + unpaid);

    const id = code(data, 'DH');
    const record = {
        id,
        code: id,
        type: 'sale',
        sourceCode: inv.code,
        returnCode: ret.code,
        exchangeCode: newInv.code,
        items: ret.items,
        exchangeItems: newInv.items,
        returnValue,
        exchangeValue,
        debtReduction: amount(ret.debtReduction || 0),
        credit,
        net,
        method: methodLabel(method),
        reason: (input.reason || 'Đổi hàng').slice(0, 500),
        cashier: user.name || '',
        branch: br,
        customerId: cust?.id || null,
        customer: inv.customer || '',
        ...timestamp()
    };
    if (!Array.isArray(data.exchanges)) data.exchanges = [];
    data.exchanges.unshift(record);
    return record;
}

// Đổi hàng với nhà cung cấp: trả máy lỗi, nhận máy/sản phẩm thay thế, bù chênh lệch.
// Cũng chạy nguyên tử: gọi importReturn và importGoods nội bộ trong cùng transaction.
// Hàng trả cấn trừ vào phiếu nhập mới; chỉ chênh lệch mới sinh phiếu thu/chi.
function exchangeImport(data, user, input) {
    requirePermission(user, 'imports');
    const imp = data.imports.find((i) => i.id === input.importId || i.code === input.importId);
    if (!imp) fail('Không tìm thấy phiếu nhập để đổi hàng.');
    branch(data, user, branchOf(imp));
    if (imp.status === 'cancelled') fail('Phiếu nhập đã hủy; không đổi hàng được.', 409);
    if (!Array.isArray(input.returnItems) || !input.returnItems.length)
        fail('Chọn ít nhất một sản phẩm trả lại NCC.');
    if (!Array.isArray(input.exchangeItems) || !input.exchangeItems.length)
        fail('Chọn ít nhất một sản phẩm NCC đổi lại.');

    const br = branchOf(imp);
    const method = paymentMethod(input.method || 'transfer');
    const supplier = data.suppliers.find((s) => s.id === imp.supplierId || s.code === imp.nccCode);
    // Toàn bộ chứng từ của lần đổi hàng dùng chung một mốc thời gian do người dùng chọn.
    const docTime = documentTime(input, user);

    // 1. Trả hàng NCC: trừ kho, cấn nợ nhưng KHÔNG ghi phiếu thu (sẽ cấn trừ bên dưới).
    const ret = importReturn(
        data,
        user,
        {
            importId: imp.id,
            items: input.returnItems,
            refundMethod: method,
            reason: (input.reason || 'Đổi hàng NCC').slice(0, 500)
        },
        { settleInCash: false, time: docTime }
    );

    // 2. Nhập hàng thay thế: cộng kho, chưa ghi nhận công nợ (chốt ở bước 3).
    const currentSupplierCode = supplier?.code || imp.nccCode;
    const newImp = importGoods(
        data,
        user,
        {
            branch: br,
            supplierCode: currentSupplierCode,
            items: input.exchangeItems,
            paid: 0,
            paymentMethod: method,
            note: `Đổi hàng từ ${imp.code}`
        },
        { deferDebt: true, time: docTime }
    );

    const returnValue = amount(ret.totalRefund);
    const exchangeValue = amount(newImp.needPay);
    // Phần đã cấn vào công nợ NCC (debtReduced) không phải tiền; chỉ phần shop đã thực trả
    // cho hàng trả (NCC phải hoàn) mới cấn được sang phiếu nhập mới.
    const paidForReturn = amount(returnValue - amount(ret.debtReduced || 0));
    const net = exchangeValue - returnValue;
    const credit = Math.min(paidForReturn, exchangeValue);
    const cashOut = Math.max(0, net); // nhận hàng đắt hơn: shop chi thêm đúng phần chênh lệch
    const cashIn = Math.max(0, paidForReturn - exchangeValue); // NCC chỉ hoàn phần shop đã trả
    const unpaid = exchangeValue - credit - cashOut;

    // 3. Cấn trừ vào phiếu nhập mới; chỉ tiền thật mới đi qua quỹ.
    newImp.paid = amount(credit + cashOut);
    if (cashOut > 0)
        voucher(data, {
            type: 'chi',
            category: 'Chi bù đổi hàng NCC',
            value: cashOut,
            person: newImp.nccName || imp.nccName || 'Nhà cung cấp',
            method,
            branch: br,
            importId: newImp.id,
            supplierId: supplier?.id,
            time: docTime,
            note: `Chi thêm đổi hàng ${newImp.code} (từ ${imp.code})`
        });
    if (cashIn > 0)
        voucher(data, {
            type: 'thu',
            category: 'Thu bù đổi hàng NCC',
            value: cashIn,
            person: newImp.nccName || imp.nccName || 'Nhà cung cấp',
            method,
            branch: br,
            importId: newImp.id,
            supplierId: supplier?.id,
            time: docTime,
            note: `NCC hoàn thêm đổi hàng ${newImp.code} (từ ${imp.code})`
        });

    // importReturn đã trừ phần cấn nợ; importGoods (deferDebt) chưa cộng nợ → cộng phần còn thiếu.
    if (supplier) supplier.debt = amount(supplier.debt + unpaid);

    const id = code(data, 'DH');
    const record = {
        id,
        code: id,
        type: 'import',
        sourceCode: imp.code,
        returnCode: ret.code,
        exchangeCode: newImp.code,
        items: ret.items,
        exchangeItems: newImp.items,
        returnValue,
        exchangeValue,
        debtReduction: amount(ret.debtReduced || 0),
        credit,
        net,
        method: methodLabel(method),
        reason: (input.reason || 'Đổi hàng NCC').slice(0, 500),
        cashier: user.name || '',
        branch: br,
        supplierId: supplier?.id || imp.supplierId || null,
        nccCode: currentSupplierCode || '',
        supplierName: newImp.nccName || imp.nccName || '',
        ...docTime
    };
    if (!Array.isArray(data.exchanges)) data.exchanges = [];
    data.exchanges.unshift(record);
    return record;
}

function execute(data, user, type, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        fail('Nội dung thao tác không hợp lệ.');
    for (const key of ['note', 'reason', 'category', 'person'])
        if (
            input[key] !== undefined &&
            (typeof input[key] !== 'string' || input[key].length > 5000)
        )
            fail(`Trường ${key} không hợp lệ.`);
    for (const listKey of ['items', 'returnItems', 'exchangeItems']) {
        if (input[listKey] === undefined) continue;
        const list = input[listKey];
        if (!Array.isArray(list) || list.length > 1000) fail('Danh sách hàng không hợp lệ.');
        for (const row of list) {
            if (
                !row ||
                typeof row !== 'object' ||
                typeof row.code !== 'string' ||
                row.code.length > 160
            )
                fail('Dòng hàng không hợp lệ.');
            if (
                row.imeis !== undefined &&
                (!Array.isArray(row.imeis) ||
                    row.imeis.some((i) => typeof i !== 'string' || !i || i.length > 200))
            )
                fail('Danh sách IMEI không hợp lệ.');
        }
    }
    switch (type) {
        case 'sale': {
            const inv = sale(data, user, input);
            recordActivity(data, {
                type: 'sale',
                title: user.name || inv.cashier || 'Thu ngân',
                action: `Vừa bán đơn hàng ${inv.code}${inv.customer && inv.customer !== 'Khách lẻ' ? ` cho ${inv.customer}` : ''}`,
                val: inv.total,
                branch: inv.branch,
                time: inv.time,
                createdAt: inv.createdAt
            });
            return inv;
        }
        case 'return': {
            const ret = returnGoods(data, user, input);
            recordActivity(data, {
                type: 'return',
                title: user.name || ret.cashier || 'Thu ngân',
                action: `Trả hàng đơn ${ret.invoiceCode || ''} (${ret.code})`,
                val: ret.totalRefund ? -ret.totalRefund : 0,
                branch: ret.branch,
                time: ret.time,
                createdAt: ret.createdAt
            });
            return ret;
        }
        case 'cancel': {
            const can = returnGoods(data, user, input, true);
            recordActivity(data, {
                type: 'cancel',
                title: user.name || can.cashier || 'Thu ngân',
                action: `Hủy đơn hàng ${can.invoiceCode || can.code}${can.reason ? `: ${can.reason}` : ''}`,
                val: can.totalRefund ? -can.totalRefund : 0,
                branch: can.branch,
                time: can.time,
                createdAt: can.createdAt
            });
            return can;
        }
        case 'import': {
            const imp = importGoods(data, user, input);
            recordActivity(data, {
                type: 'import',
                title: user.name || imp.creator || 'Quản lý kho',
                action: `Nhập hàng ${imp.code}${imp.nccName ? ` từ ${imp.nccName}` : ''}`,
                val: imp.needPay,
                branch: imp.branch,
                time: imp.time,
                createdAt: imp.createdAt
            });
            return imp;
        }
        case 'cancel_import': {
            const cImp = cancelImport(data, user, input);
            recordActivity(data, {
                type: 'cancel_import',
                title: user.name || 'Quản lý kho',
                action: `Hủy phiếu nhập ${cImp.code}${cImp.cancelReason ? `: ${cImp.cancelReason}` : ''}`,
                val: cImp.needPay ? -cImp.needPay : 0,
                branch: cImp.branch,
                time: cImp.cancelTime || cImp.time,
                createdAt: cImp.cancelledAt || cImp.createdAt
            });
            return cImp;
        }
        case 'return_import': {
            const rImp = importReturn(data, user, input);
            recordActivity(data, {
                type: 'return_import',
                title: user.name || rImp.cashier || 'Quản lý kho',
                action: `Trả hàng nhập ${rImp.code} cho ${rImp.nccName || 'nhà cung cấp'} (từ ${rImp.importCode})${rImp.reason ? `: ${rImp.reason}` : ''}`,
                val: rImp.totalRefund ? -rImp.totalRefund : 0,
                branch: rImp.branch,
                time: rImp.time,
                createdAt: rImp.createdAt
            });
            return rImp;
        }
        case 'exchange_sale': {
            const ex = exchangeSale(data, user, input);
            recordActivity(data, {
                type: 'exchange',
                title: user.name || ex.cashier || 'Thu ngân',
                action: `Đổi hàng khách ${ex.code} (${ex.sourceCode} → ${ex.exchangeCode})${ex.net ? `, bù ${ex.net > 0 ? '+' : '-'}${ex.net !== 0 ? Math.abs(ex.net).toLocaleString('vi-VN') : '0'} đ` : ''}`,
                val: ex.net,
                branch: ex.branch,
                time: ex.time,
                createdAt: ex.createdAt
            });
            return ex;
        }
        case 'exchange_import': {
            const ex = exchangeImport(data, user, input);
            recordActivity(data, {
                type: 'exchange',
                title: user.name || ex.cashier || 'Quản lý kho',
                action: `Đổi hàng NCC ${ex.code} (${ex.sourceCode} → ${ex.exchangeCode})${ex.net ? `, bù ${ex.net > 0 ? '+' : '-'}${ex.net !== 0 ? Math.abs(ex.net).toLocaleString('vi-VN') : '0'} đ` : ''}`,
                val: ex.net,
                branch: ex.branch,
                time: ex.time,
                createdAt: ex.createdAt
            });
            return ex;
        }
        case 'debt': {
            const res = payDebt(data, user, input);
            const isCust = input.type === 'thu';
            const partner = (isCust ? data.customers : data.suppliers).find(
                (x) => x.id === input.partnerId || x.code === input.partnerId
            );
            const pName = partner ? partner.name : isCust ? 'Khách hàng' : 'Nhà cung cấp';
            recordActivity(data, {
                type: 'debt',
                title: user.name || 'Thu ngân',
                action: isCust ? `Thu nợ ${pName}` : `Chi trả nợ ${pName}`,
                val: isCust ? res.amount : -res.amount,
                branch: input.branch || branchOf(user),
                time: timestamp().time,
                createdAt: timestamp().createdAt
            });
            return res;
        }
        case 'cash': {
            const entry = cashEntry(data, user, input);
            const isThu = entry.type === 'thu';
            recordActivity(data, {
                type: isThu ? 'cash_in' : 'cash_out',
                title: user.name || 'Thủ quỹ',
                action: `Lập phiếu ${isThu ? 'thu' : 'chi'} (${entry.code}): ${entry.category || entry.note || ''}`,
                val: isThu ? entry.amount : -entry.amount,
                branch: entry.branch,
                time: entry.time,
                createdAt: entry.createdAt
            });
            return entry;
        }
        case 'transfer': {
            const tf = transfer(data, user, input);
            recordActivity(data, {
                type: 'transfer',
                title: user.name || tf.cashier || 'Quản lý kho',
                action: `Chuyển hàng ${tf.code} từ ${tf.fromBranch} sang ${tf.toBranch} (${tf.totalQty} món)`,
                val: tf.totalValue,
                branch: tf.fromBranch,
                time: tf.time,
                createdAt: tf.createdAt
            });
            return tf;
        }
        case 'receive': {
            const rc = receive(data, user, input);
            recordActivity(data, {
                type: 'receive',
                title: user.name || rc.receiver || 'Quản lý kho',
                action: `Nhận hàng chuyển kho ${rc.code} tại ${rc.toBranch}`,
                val: rc.totalValue,
                branch: rc.toBranch,
                time: rc.receivedTime || rc.time,
                createdAt: rc.createdAt
            });
            return rc;
        }
        case 'stocktake': {
            const st = stocktake(data, user, input);
            recordActivity(data, {
                type: 'stocktake',
                title: user.name || st.cashier || 'Kiểm kho',
                action:
                    st.status === 'balanced'
                        ? `Cân bằng kho ${st.code} (${st.branch})`
                        : `Lưu tạm kiểm kho ${st.code} (${st.branch})`,
                val:
                    st.totalVariance !== 0
                        ? `${st.totalVariance > 0 ? '+' : ''}${st.totalVariance} SL`
                        : '',
                branch: st.branch,
                time: st.time,
                createdAt: st.createdAt
            });
            return st;
        }
        case 'shareProduct': {
            const sp = shareProduct(data, user, input);
            recordActivity(data, {
                type: 'shared_warehouse',
                title: user.name || 'Quản lý',
                action: `Chia sẻ sản phẩm ${sp.name} lên kho chung`,
                branch: sp.ownerBranch
            });
            return sp;
        }
        case 'unshareProduct': {
            const result = unshareProduct(data, user, input);
            recordActivity(data, {
                type: 'shared_warehouse',
                title: user.name || 'Quản lý',
                action: 'Gỡ sản phẩm khỏi kho chung'
            });
            return result;
        }
        case 'updateSharedProduct': {
            const result = updateSharedProduct(data, user, input);
            recordActivity(data, {
                type: 'shared_warehouse',
                title: user.name || 'Quản lý',
                action: `Cập nhật thông tin sản phẩm kho chung ${result.name}`
            });
            return result;
        }
        case 'deliverySale': {
            return deliverySale(data, user, input);
        }
        case 'delivery': {
            return deliveryOrder(data, user, input);
        }
        case 'cancelDelivery': {
            return cancelDeliveryOrder(data, user, input);
        }
        case 'updateDeliveryStatus': {
            return updateDeliveryOrderStatus(data, user, input);
        }
        case 'returnDelivery': {
            return returnDeliveryOrder(data, user, input);
        }
        case 'settleDeliveryCod': {
            return settleDeliveryCodOrder(data, user, input);
        }
        default:
            fail('Thao tác không hợp lệ.', 400);
    }
}
module.exports = {
    execute,
    amount,
    fail,
    branchOf,
    recordActivity,
    syncSharedAvailability,
    productHasHistory,
    cancelDeliveryOrder,
    returnDeliveryOrder,
    importReturn,
    exchangeSale,
    exchangeImport
};
