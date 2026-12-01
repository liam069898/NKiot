'use strict';
// Chặn hồi quy lỗi "hóa đơn sai giờ": mọi giờ phải là giờ Việt Nam (UTC+7) cố định,
// bất kể tiến trình/thiết bị đang chạy múi giờ nào.
const test = require('node:test');
const assert = require('node:assert');
const {
    vnDateTimeString,
    vnDayKey,
    vnTimestamp,
    getCurrentDateTimeString,
    parseRecordDate,
    vnTodayStart,
    vnDateParts
} = require('../app-utils');

test('vnDateTimeString luôn trả giờ Việt Nam với mốc UTC đã biết', () => {
    assert.strictEqual(vnDateTimeString(new Date('2026-11-29T13:24:52.308Z')), '29/11/2026 20:24');
    assert.strictEqual(vnDateTimeString(new Date('2026-11-29T17:05:00Z')), '30/11/2026 00:05');
    assert.strictEqual(vnDateTimeString(new Date('2026-11-30T00:00:00Z')), '30/11/2026 07:00');
});

test('vnTimestamp ghép đúng cặp time/createdAt', () => {
    const ts = vnTimestamp(new Date('2026-11-29T07:52:29.919Z'));
    assert.strictEqual(ts.time, '29/11/2026 14:52');
    assert.strictEqual(ts.createdAt, '2026-11-29T07:52:29.919Z');
});

test('giờ không phụ thuộc TZ của tiến trình', () => {
    const sample = new Date('2026-06-15T20:30:00Z');
    assert.strictEqual(vnDateTimeString(sample), '16/06/2026 03:30');
    assert.strictEqual(vnDateParts(sample).hour, 3);
});

test('chuỗi giờ đã lưu đọc lại ra đúng thời điểm UTC ban đầu', () => {
    const createdAt = '2026-11-29T13:24:52.308Z';
    const stored = vnDateTimeString(new Date(createdAt));
    const parsed = parseRecordDate(stored);
    const deltaMin = Math.abs(parsed.getTime() - Date.parse(createdAt)) / 60000;
    assert.ok(deltaMin < 1, `lệch ${deltaMin} phút`);
    assert.strictEqual(vnDateTimeString(parsed), stored);
});

test('mốc đầu ngày tính theo lịch Việt Nam', () => {
    // 18:00Z = 01:00 ngày 30/11 giờ VN
    const start = vnTodayStart(new Date('2026-11-29T18:00:00Z'));
    assert.strictEqual(vnDayKey(new Date(start)), '2026-11-30');
    assert.strictEqual(vnDayKey(new Date('2026-11-29T16:59:00Z')), '2026-11-29');
    assert.strictEqual(vnDayKey(new Date('2026-11-29T17:00:00Z')), '2026-11-30');
});

test('getCurrentDateTimeString trả đúng định dạng DD/MM/YYYY HH:mm', () => {
    assert.match(getCurrentDateTimeString(), /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
});
