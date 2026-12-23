const allowedOrigin = 'https://dubai-essences.luismolina01115.workers.dev';
const allowedHostname = 'dubai-essences.luismolina01115.workers.dev';
const receiptBucket = 'order-payment-receipts';
const maxReceiptBytes = 5 * 1024 * 1024;
const maxJsonRequestBytes = 20_000;
const maxMultipartRequestBytes = maxReceiptBytes + 30_000;
const receiptExtensions: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/gif': 'gif',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
};

const corsHeaders = (origin: string) => ({
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin'
});

const jsonResponse = (status: number, body: Record<string, unknown>, origin: string) =>
    new Response(JSON.stringify(body), {
        status,
        headers: {
            ...corsHeaders(origin),
            'Content-Type': 'application/json'
        }
    });

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const hasReceiptSignature = (contentType: string, bytes: Uint8Array) => {
    if (contentType === 'application/pdf') {
        return new TextDecoder().decode(bytes.slice(0, 5)) === '%PDF-';
    }
    if (contentType === 'image/jpeg') {
        return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }
    if (contentType === 'image/png') {
        return bytes.slice(0, 8).join(',') === '137,80,78,71,13,10,26,10';
    }
    if (contentType === 'image/gif') {
        const signature = new TextDecoder().decode(bytes.slice(0, 6));
        return signature === 'GIF87a' || signature === 'GIF89a';
    }
    if (contentType === 'image/webp') {
        return new TextDecoder().decode(bytes.slice(0, 4)) === 'RIFF'
            && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP';
    }
    return false;
};

Deno.serve(async (request) => {
    const origin = request.headers.get('origin') || '';
    if (origin !== allowedOrigin) {
        return new Response('Forbidden origin', { status: 403 });
    }
    if (request.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders(origin) });
    }
    if (request.method !== 'POST') {
        return jsonResponse(405, { error: 'Method not allowed' }, origin);
    }
    const requestContentType = request.headers.get('content-type') || '';
    const contentType = requestContentType.toLowerCase();
    const isJson = contentType.startsWith('application/json');
    const isMultipart = contentType.startsWith('multipart/form-data;');
    if (!isJson && !isMultipart) {
        return jsonResponse(415, { error: 'Content type must be JSON or multipart form data' }, origin);
    }
    const requestSizeLimit = isMultipart ? maxMultipartRequestBytes : maxJsonRequestBytes;
    if (Deno.env.get('STORE_ORDERS_ENABLED') !== 'true') {
        return jsonResponse(503, { error: 'Order submission is not enabled' }, origin);
    }

    const contentLengthHeader = request.headers.get('content-length');
    const contentLength = contentLengthHeader ? Number(contentLengthHeader) : 0;
    if (!Number.isFinite(contentLength) || contentLength > requestSizeLimit) {
        return jsonResponse(413, { error: 'Request is too large' }, origin);
    }

    const reader = request.body?.getReader();
    if (!reader) {
        return jsonResponse(400, { error: 'Invalid request' }, origin);
    }

    const chunks: Uint8Array[] = [];
    let requestBytes = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            requestBytes += value.byteLength;
            if (requestBytes > requestSizeLimit) {
                try {
                    await reader.cancel();
                } catch (error) {
                    console.error('Could not cancel oversized order request:', error);
                }
                return jsonResponse(413, { error: 'Request is too large' }, origin);
            }
            chunks.push(value);
        }
    } catch (error) {
        console.error('Could not read order request body:', error);
        return jsonResponse(400, { error: 'Invalid request' }, origin);
    }

    const requestBody = new Uint8Array(requestBytes);
    let bodyOffset = 0;
    for (const chunk of chunks) {
        requestBody.set(chunk, bodyOffset);
        bodyOffset += chunk.byteLength;
    }
    let body: unknown;
    let receiptFile: File | null = null;
    try {
        if (isMultipart) {
            const multipartRequest = new Request(request.url, {
                method: 'POST',
                headers: { 'content-type': requestContentType },
                body: requestBody
            });
            const formData = await multipartRequest.formData();
            const orderPayload = formData.get('order');
            if (typeof orderPayload !== 'string') {
                return jsonResponse(400, { error: 'Order data is missing' }, origin);
            }
            body = JSON.parse(orderPayload);

            const receiptEntry = formData.get('receipt');
            if (receiptEntry !== null) {
                if (!(receiptEntry instanceof File) || receiptEntry.size === 0) {
                    return jsonResponse(400, { error: 'The payment receipt is invalid' }, origin);
                }
                receiptFile = receiptEntry;
            }
        } else {
            body = JSON.parse(new TextDecoder().decode(requestBody));
        }
    } catch (error) {
        console.error('Invalid order request body:', error);
        return jsonResponse(400, { error: 'Invalid request' }, origin);
    }
    if (!isRecord(body)) {
        return jsonResponse(400, { error: 'Invalid request' }, origin);
    }

    let receiptBytes: Uint8Array | null = null;
    if (receiptFile) {
        if (receiptFile.size > maxReceiptBytes || !receiptExtensions[receiptFile.type]) {
            return jsonResponse(400, { error: 'El comprobante debe ser una imagen o PDF de hasta 5 MB.' }, origin);
        }
        try {
            receiptBytes = new Uint8Array(await receiptFile.arrayBuffer());
        } catch (error) {
            console.error('Could not read payment receipt:', error);
            return jsonResponse(400, { error: 'No se pudo leer el comprobante.' }, origin);
        }
        if (!hasReceiptSignature(receiptFile.type, receiptBytes)) {
            return jsonResponse(400, { error: 'El tipo de archivo no coincide con su contenido.' }, origin);
        }
    }

    const customerName = typeof body.customerName === 'string' ? body.customerName.trim() : '';
    const customerEmail = typeof body.customerEmail === 'string' ? body.customerEmail.trim() : '';
    const customerPhone = typeof body.customerPhone === 'string' ? body.customerPhone.trim() : '';
    const customerAddress = typeof body.customerAddress === 'string' ? body.customerAddress.trim() : '';
    const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
    const privacyAccepted = body.privacyAccepted === true;
    const items = body.items;

    if (
        customerName.length > 120 ||
        customerEmail.length > 254 ||
        customerPhone.length > 40 ||
        customerAddress.length > 500 ||
        !privacyAccepted ||
        turnstileToken.length === 0 || turnstileToken.length > 2048 ||
        !Array.isArray(items) || items.length === 0 || items.length > 20
    ) {
        return jsonResponse(400, { error: 'Revisa los datos del pedido e inténtalo de nuevo.' }, origin);
    }

    const orderItems: Array<{ product_id: string; quantity: number }> = [];
    for (const item of items) {
        if (
            !isRecord(item) ||
            typeof item.productId !== 'string' ||
            item.productId.trim().length === 0 ||
            item.productId.trim().length > 160 ||
            !Number.isSafeInteger(item.quantity) ||
            Number(item.quantity) < 1 ||
            Number(item.quantity) > 99
        ) {
            return jsonResponse(400, { error: 'Hay productos no válidos en la bolsa.' }, origin);
        }
        orderItems.push({
            product_id: item.productId.trim(),
            quantity: Number(item.quantity)
        });
    }

    const turnstileSecret = Deno.env.get('TURNSTILE_SECRET_KEY');
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!turnstileSecret || !supabaseUrl || !serviceRoleKey) {
        console.error('Guest order function is missing required server configuration.');
        return jsonResponse(503, { error: 'El servicio de pedidos no está configurado.' }, origin);
    }

    const verificationBody = new FormData();
    verificationBody.set('secret', turnstileSecret);
    verificationBody.set('response', turnstileToken);

    let verificationResponse: Response;
    try {
        verificationResponse = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            body: verificationBody
        });
    } catch (error) {
        console.error('Turnstile verification request failed:', error);
        return jsonResponse(502, { error: 'No se pudo verificar la protección anti-spam.' }, origin);
    }
    if (!verificationResponse.ok) {
        console.error('Turnstile verification returned HTTP status:', verificationResponse.status);
        return jsonResponse(502, { error: 'No se pudo verificar la protección anti-spam.' }, origin);
    }

    let verification: unknown;
    try {
        verification = await verificationResponse.json();
    } catch (error) {
        console.error('Turnstile returned invalid verification data:', error);
        return jsonResponse(502, { error: 'No se pudo verificar la protección anti-spam.' }, origin);
    }
    if (
        !isRecord(verification) ||
        verification.success !== true ||
        verification.hostname !== allowedHostname ||
        verification.action !== 'create_order'
    ) {
        return jsonResponse(403, { error: 'La verificación anti-spam ha caducado. Inténtalo de nuevo.' }, origin);
    }

    let orderResponse: Response;
    try {
        orderResponse = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/create_guest_store_order`, {
            method: 'POST',
            headers: {
                'apikey': serviceRoleKey,
                'Authorization': `Bearer ${serviceRoleKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                p_customer_name: customerName,
                p_customer_email: customerEmail,
                p_customer_phone: customerPhone,
                p_customer_address: customerAddress,
                p_items: orderItems,
                p_privacy_accepted: privacyAccepted
            })
        });
    } catch (error) {
        console.error('Supabase order request failed:', error);
        return jsonResponse(502, { error: 'No se pudo guardar el pedido en este momento.' }, origin);
    }

    if (!orderResponse.ok) {
        let orderErrorDetail = '';
        try {
            orderErrorDetail = await orderResponse.text();
        } catch (error) {
            console.error('Could not read Supabase order error response:', error);
        }
        console.error(
            'Supabase rejected the order request with HTTP status:',
            orderResponse.status,
            'response:',
            orderErrorDetail.slice(0, 500)
        );
        return orderResponse.status === 400
            ? jsonResponse(409, { error: 'No se pudo validar el pedido. Revisa los datos y la disponibilidad e inténtalo de nuevo.' }, origin)
            : jsonResponse(500, { error: 'No se pudo guardar el pedido en este momento.' }, origin);
    }

    let order: unknown;
    try {
        order = await orderResponse.json();
    } catch (error) {
        console.error('Supabase returned invalid order data:', error);
        return jsonResponse(502, { error: 'No se pudo confirmar el pedido guardado.' }, origin);
    }
    if (
        !isRecord(order) ||
        typeof order.orderId !== 'string' ||
        !Array.isArray(order.items) ||
        typeof order.total !== 'number'
    ) {
        console.error('Supabase returned an incomplete order response.');
        return jsonResponse(502, { error: 'No se pudo confirmar el pedido guardado.' }, origin);
    }

    if (!receiptFile || !receiptBytes) {
        return jsonResponse(200, { ...order, receiptUploaded: false }, origin);
    }

    const receiptPath = `${order.orderId}/${crypto.randomUUID()}.${receiptExtensions[receiptFile.type]}`;
    const encodedReceiptPath = receiptPath.split('/').map(encodeURIComponent).join('/');
    const storageBaseUrl = supabaseUrl.replace(/\/+$/, '');
    const storageObjectUrl = `${storageBaseUrl}/storage/v1/object/${receiptBucket}/${encodedReceiptPath}`;
    let receiptUploadResponse: Response;
    try {
        receiptUploadResponse = await fetch(storageObjectUrl, {
            method: 'POST',
            headers: {
                'apikey': serviceRoleKey,
                'Authorization': `Bearer ${serviceRoleKey}`,
                'Content-Type': receiptFile.type,
                'x-upsert': 'false'
            },
            body: receiptBytes
        });
    } catch (error) {
        console.error('Payment receipt upload request failed:', error);
        return jsonResponse(200, { ...order, receiptUploaded: false }, origin);
    }
    if (!receiptUploadResponse.ok) {
        console.error('Payment receipt upload returned HTTP status:', receiptUploadResponse.status);
        return jsonResponse(200, { ...order, receiptUploaded: false }, origin);
    }

    let receiptLinkResponse: Response;
    try {
        receiptLinkResponse = await fetch(
            `${storageBaseUrl}/rest/v1/store_orders?id=eq.${encodeURIComponent(order.orderId)}`,
            {
                method: 'PATCH',
                headers: {
                    'apikey': serviceRoleKey,
                    'Authorization': `Bearer ${serviceRoleKey}`,
                    'Content-Type': 'application/json',
                    'Prefer': 'return=minimal'
                },
                body: JSON.stringify({ payment_receipt_path: receiptPath })
            }
        );
    } catch (error) {
        console.error('Could not link payment receipt to the order:', error);
        receiptLinkResponse = new Response(null, { status: 500 });
    }
    if (!receiptLinkResponse.ok) {
        console.error('Linking payment receipt returned HTTP status:', receiptLinkResponse.status);
        try {
            const cleanupResponse = await fetch(`${storageBaseUrl}/storage/v1/object/${receiptBucket}`, {
                method: 'DELETE',
                headers: {
                    'apikey': serviceRoleKey,
                    'Authorization': `Bearer ${serviceRoleKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ prefixes: [receiptPath] })
            });
            if (!cleanupResponse.ok) {
                console.error('Could not remove an unlinked payment receipt:', cleanupResponse.status);
            }
        } catch (error) {
            console.error('Could not clean up an unlinked payment receipt:', error);
        }
        return jsonResponse(200, { ...order, receiptUploaded: false }, origin);
    }

    return jsonResponse(200, { ...order, receiptUploaded: true }, origin);
});
