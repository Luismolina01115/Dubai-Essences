const adminClient = window.SUPABASE_CONFIG?.url && window.SUPABASE_CONFIG?.anonKey
    ? window.supabase.createClient(window.SUPABASE_CONFIG.url, window.SUPABASE_CONFIG.anonKey)
    : null;

const loginPanel = document.querySelector('[data-login-panel]');
const loginForm = document.querySelector('[data-login-form]');
const loginStatus = document.querySelector('[data-login-status]');
const dashboard = document.querySelector('[data-dashboard]');
const dashboardStatus = document.querySelector('[data-dashboard-status]');
const signOutButton = document.querySelector('[data-sign-out]');
const productForm = document.querySelector('[data-product-form]');
const productList = document.querySelector('[data-product-list]');
const contentForm = document.querySelector('[data-content-form]');
const conversationList = document.querySelector('[data-conversation-list]');
const adminMessages = document.querySelector('[data-admin-messages]');
const adminChatForm = document.querySelector('[data-admin-chat-form]');
const ordersList = document.querySelector('[data-orders-list]');
const chatUnreadBadge = document.querySelector('[data-chat-unread-count]');
const adminNotificationButton = document.querySelector('[data-enable-admin-notifications]');
const adminNotificationStatus = document.querySelector('[data-admin-notification-status]');
const imageFileInput = productForm.querySelector('[name="image-file"]');
const imageUrlInput = productForm.elements.image;
const imagePreviewWrap = productForm.querySelector('[data-image-preview-wrap]');
const imagePreview = productForm.querySelector('[data-image-preview]');
const contentKeys = ['hero_intro', 'manifesto_title', 'manifesto_text'];
const productImageBucket = 'product-images';
const maxProductImageSize = 5 * 1024 * 1024;
const productImageExtensions = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp'
};

let currentAdmin = null;
let authenticatedUser = null;
let currentConversation = null;
let messageChannel = null;
let conversationChannel = null;
let orderChannel = null;
let messageNotificationChannel = null;
let products = [];
let previewObjectUrl = null;
let conversations = [];
const unreadMessagesByConversation = new Map();

const setStatus = (element, message, isError = false) => {
    element.textContent = message;
    element.dataset.error = String(isError);
};

const updateUnreadMessageBadge = () => {
    const unreadCount = Array.from(unreadMessagesByConversation.values())
        .reduce((total, count) => total + count, 0);
    chatUnreadBadge.hidden = unreadCount === 0;
    chatUnreadBadge.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
    chatUnreadBadge.setAttribute('aria-label', `${unreadCount} mensajes sin leer`);
};

const updateAdminNotificationControls = () => {
    if (!('Notification' in window)) {
        adminNotificationButton.hidden = true;
        adminNotificationStatus.textContent = 'Este navegador no admite notificaciones del sistema.';
        return;
    }

    adminNotificationButton.hidden = Notification.permission !== 'default';
    adminNotificationStatus.textContent = Notification.permission === 'granted'
        ? 'Notificaciones del navegador activadas.'
        : Notification.permission === 'denied'
            ? 'Las notificaciones están bloqueadas en los ajustes del navegador.'
            : '';
};

adminNotificationButton.addEventListener('click', async () => {
    try {
        await Notification.requestPermission();
        updateAdminNotificationControls();
    } catch (error) {
        console.error('No se pudo solicitar permiso para notificaciones administrativas:', error);
        adminNotificationStatus.textContent = 'No se pudo activar las notificaciones del navegador.';
    }
});

updateUnreadMessageBadge();
updateAdminNotificationControls();

const showImagePreview = (source) => {
    if (previewObjectUrl && previewObjectUrl !== source) {
        URL.revokeObjectURL(previewObjectUrl);
    }

    previewObjectUrl = source && source.startsWith('blob:') ? source : null;
    imagePreviewWrap.hidden = !source;
    if (source) {
        imagePreview.src = source;
    } else {
        imagePreview.removeAttribute('src');
    }
};

const getProductImagePath = (imageUrl) => {
    if (!window.SUPABASE_CONFIG?.url) {
        return null;
    }

    const publicUrlPrefix = `${window.SUPABASE_CONFIG.url}/storage/v1/object/public/${productImageBucket}/`;
    if (typeof imageUrl !== 'string' || !imageUrl.startsWith(publicUrlPrefix)) {
        return null;
    }

    const path = imageUrl.slice(publicUrlPrefix.length).split('?')[0];
    return path.startsWith('products/') ? path : null;
};

imageFileInput.addEventListener('change', () => {
    const file = imageFileInput.files[0];
    if (!file) {
        showImagePreview(imageUrlInput.value.trim());
        return;
    }

    previewObjectUrl = URL.createObjectURL(file);
    showImagePreview(previewObjectUrl);
});

imageUrlInput.addEventListener('input', () => {
    imageFileInput.value = '';
    showImagePreview(imageUrlInput.value.trim());
});

const showLogin = (message = '', isError = false) => {
    loginPanel.hidden = false;
    dashboard.hidden = true;
    signOutButton.hidden = !authenticatedUser;
    setStatus(loginStatus, message, isError);
};

const showDashboard = () => {
    loginPanel.hidden = true;
    dashboard.hidden = false;
    signOutButton.hidden = false;
    document.querySelector('[data-admin-email]').textContent = currentAdmin.email;
};

const authorizeAdmin = async (user) => {
    if (!user || !adminClient) {
        currentAdmin = null;
        authenticatedUser = null;
        showLogin('No se pudo comprobar la sesión. Configura la conexión con Supabase.', true);
        return;
    }

    authenticatedUser = user;
    const { data, error } = await adminClient
        .from('store_admins')
        .select('user_id')
        .eq('user_id', user.id)
        .maybeSingle();

    if (error) {
        currentAdmin = null;
        showLogin('No se pudieron comprobar los permisos. Ejecuta la migración de Supabase y vuelve a intentarlo.', true);
        console.error('Error al comprobar permisos administrativos:', error);
        return;
    }

    if (!data) {
        currentAdmin = null;
        showLogin('Esta cuenta no tiene permisos de administrador.', true);
        return;
    }

    currentAdmin = user;
    showDashboard();
    await loadProducts();
    await loadContent();
    await loadOrders();
    await loadConversations();
    if (orderChannel) {
        await adminClient.removeChannel(orderChannel);
    }
    orderChannel = adminClient
        .channel('admin-order-list')
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'store_orders'
        }, loadOrders)
        .subscribe((connectionStatus) => {
            if (connectionStatus === 'CHANNEL_ERROR' || connectionStatus === 'TIMED_OUT') {
                setStatus(dashboardStatus, 'No se están recibiendo pedidos en tiempo real.', true);
            }
        });
    if (conversationChannel) {
        await adminClient.removeChannel(conversationChannel);
    }
    conversationChannel = adminClient
        .channel('admin-conversation-list')
        .on('postgres_changes', {
            event: '*',
            schema: 'public',
            table: 'store_conversations'
        }, loadConversations)
        .subscribe();
    startAdminMessageNotifications();
};

const setActiveTab = (name) => {
    document.querySelectorAll('[data-tab]').forEach((button) => {
        const selected = button.dataset.tab === name;
        button.setAttribute('aria-selected', String(selected));
    });
    document.querySelectorAll('.admin-panel[data-panel]').forEach((panel) => {
        panel.hidden = panel.dataset.panel !== name;
    });
};

document.querySelectorAll('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => setActiveTab(button.dataset.tab));
});

const renderProducts = () => {
    productList.replaceChildren();

    if (products.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'empty-state';
        empty.textContent = 'No hay productos para mostrar.';
        productList.append(empty);
        return;
    }

    products.filter((product) => !product.deleted).forEach((product) => {
        const entry = document.createElement('div');
        entry.className = 'admin-product-entry';

        const button = document.createElement('button');
        button.className = 'admin-product-item';
        button.type = 'button';
        button.dataset.productId = product.id;

        const name = document.createElement('strong');
        name.textContent = product.name;
        const details = document.createElement('span');
        const price = product.price === null
            ? 'Precio pendiente'
            : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(product.price);
        const categories = Array.isArray(product.categories) && product.categories.length > 0
            ? product.categories
            : product.category === 'unisex'
                ? ['hombre', 'mujer']
                : [product.category];
        details.textContent = `${categories.join(' + ')} · ${price} · ${product.stock} unidades${product.active ? '' : ' · Oculto'}`;
        button.append(name, details);

        const deleteButton = document.createElement('button');
        deleteButton.className = 'admin-product-delete';
        deleteButton.type = 'button';
        deleteButton.dataset.deleteProductId = product.id;
        deleteButton.textContent = 'Eliminar';
        deleteButton.setAttribute('aria-label', `Eliminar ${product.name}`);

        entry.append(button, deleteButton);
        productList.append(entry);
    });
};

const resetProductForm = () => {
    productForm.reset();
    showImagePreview('');
    productForm.elements.id.value = '';
    productForm.elements.stock.value = '0';
    productForm.elements.active.checked = true;
    productForm.querySelectorAll('[name="categories"]').forEach((checkbox) => {
        checkbox.checked = false;
    });
    document.querySelector('[data-product-form-title]').textContent = 'Nuevo perfume';
};

const loadProducts = async () => {
    const { data, error } = await adminClient
        .from('store_products')
        .select('id, name, category, categories, description, image, price, stock, active, deleted')
        .order('category')
        .order('name');

    if (error) {
        setStatus(dashboardStatus, 'No se pudieron cargar los productos. Comprueba la migración y los permisos.', true);
        console.error('Error al cargar productos:', error);
        return;
    }

    if (data.length === 0 && Array.isArray(window.PERFUME_CATALOG) && window.PERFUME_CATALOG.length > 0) {
        const initialProducts = window.PERFUME_CATALOG.map((product) => ({
            id: product.name,
            name: product.name,
            category: Array.isArray(product.categories) && product.categories.length === 2
                ? 'hombre/mujer'
                : product.category,
            categories: Array.isArray(product.categories) ? product.categories : [product.category],
            description: product.description,
            image: product.image || null,
            price: Number.isFinite(product.price) ? product.price : null,
            stock: 0,
            active: true,
            deleted: false
        }));
        const { error: seedError } = await adminClient.from('store_products').insert(initialProducts);

        if (seedError) {
            setStatus(dashboardStatus, 'El catálogo está vacío y no se pudieron importar los productos iniciales.', true);
            console.error('Error al importar el catálogo inicial:', seedError);
            return;
        }

        setStatus(dashboardStatus, 'Catálogo inicial importado. Ajusta las unidades disponibles antes de publicar la disponibilidad.');
        return loadProducts();
    }

    const existingIds = new Set(data.map((product) => product.id));
    const missingProducts = window.PERFUME_CATALOG
        .filter((product) => !existingIds.has(product.name))
        .map((product) => ({
            id: product.name,
            name: product.name,
            category: Array.isArray(product.categories) && product.categories.length === 2
                ? 'hombre/mujer'
                : product.category,
            categories: Array.isArray(product.categories) ? product.categories : [product.category],
            description: product.description,
            image: product.image || null,
            price: Number.isFinite(product.price) ? product.price : null,
            stock: 0,
            active: true,
            deleted: false
        }));
    let catalogChanged = false;

    if (missingProducts.length > 0) {
        const { error: insertError } = await adminClient.from('store_products').insert(missingProducts);
        if (insertError) {
            setStatus(dashboardStatus, 'No se pudieron añadir los perfumes nuevos al catálogo.', true);
            console.error('Error al añadir perfumes al catálogo:', insertError);
            return;
        }
        catalogChanged = true;
    }

    if (catalogChanged) {
        setStatus(dashboardStatus, `Catálogo actualizado: ${missingProducts.length} perfumes nuevos.`);
        return loadProducts();
    }

    products = data.map((product) => ({
        ...product,
        categories: Array.isArray(product.categories) && product.categories.length > 0
            ? product.categories
            : product.category === 'unisex'
                ? ['hombre', 'mujer']
                : [product.category],
        price: product.price === null ? null : Number(product.price)
    }));
    renderProducts();
};

const deleteProduct = async (productId) => {
    const product = products.find((item) => item.id === productId);
    if (!product) {
        setStatus(dashboardStatus, 'No se encontró el perfume que quieres eliminar.', true);
        return;
    }

    const confirmed = window.confirm(
        `¿Eliminar "${product.name}" de la tienda? Se conservará su registro, pero dejará de mostrarse.`
    );
    if (!confirmed) {
        return;
    }

    const { data, error } = await adminClient
        .from('store_products')
        .update({
            active: false,
            deleted: true,
            image: null,
            updated_at: new Date().toISOString()
        })
        .eq('id', productId)
        .select('id')
        .maybeSingle();

    if (error) {
        setStatus(dashboardStatus, `No se pudo eliminar ${product.name}.`, true);
        console.error(`Error al eliminar ${product.name}:`, error);
        return;
    }
    if (!data) {
        setStatus(dashboardStatus, `No se encontró ${product.name} en la base de datos.`, true);
        return;
    }

    products = products.map((item) => item.id === productId
        ? { ...item, active: false, deleted: true, image: null }
        : item);
    if (productForm.elements.id.value === productId) {
        resetProductForm();
    }

    let message = `${product.name} eliminado de la tienda.`;
    const imagePath = getProductImagePath(product.image);
    if (imagePath) {
        const { error: imageError } = await adminClient.storage
            .from(productImageBucket)
            .remove([imagePath]);
        if (imageError) {
            message += ' No se pudo eliminar su imagen almacenada.';
            console.error(`Error al eliminar la imagen de ${product.name}:`, imageError);
        }
    }

    setStatus(dashboardStatus, message);
    renderProducts();
};

productList.addEventListener('click', (event) => {
    const deleteButton = event.target.closest('[data-delete-product-id]');
    if (deleteButton) {
        deleteProduct(deleteButton.dataset.deleteProductId);
        return;
    }

    const button = event.target.closest('[data-product-id]');
    if (!button) {
        return;
    }

    const product = products.find((item) => item.id === button.dataset.productId);
    if (!product) {
        setStatus(dashboardStatus, 'No se encontró el producto seleccionado.', true);
        return;
    }

    productForm.elements.id.value = product.id;
    productForm.elements.name.value = product.name;
    productForm.querySelectorAll('[name="categories"]').forEach((checkbox) => {
        const categories = Array.isArray(product.categories) && product.categories.length > 0
            ? product.categories
            : product.category === 'unisex'
                ? ['hombre', 'mujer']
                : [product.category];
        checkbox.checked = categories.includes(checkbox.value);
    });
    productForm.elements.description.value = product.description;
    productForm.elements.image.value = product.image || '';
    imageFileInput.value = '';
    showImagePreview(product.image || '');
    productForm.elements.price.value = product.price ?? '';
    productForm.elements.stock.value = product.stock;
    productForm.elements.active.checked = product.active;
    document.querySelector('[data-product-form-title]').textContent = `Editando: ${product.name}`;
    productForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

document.querySelector('[data-new-product]').addEventListener('click', resetProductForm);
document.querySelector('[data-cancel-product]').addEventListener('click', resetProductForm);

productForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!productForm.reportValidity()) {
        return;
    }

    const formData = new FormData(productForm);
    const name = formData.get('name').toString().trim();
    const priceValue = formData.get('price').toString().trim();
    const stock = Number(formData.get('stock'));
    const categories = formData.getAll('categories').map((category) => category.toString());
    const imageFile = imageFileInput.files[0];

    if (!name || categories.length === 0 || !Number.isSafeInteger(stock) || stock < 0 ||
        (priceValue && (!Number.isFinite(Number(priceValue)) || Number(priceValue) < 0))) {
        setStatus(dashboardStatus, 'Revisa el nombre, las categorías, el precio y las unidades del producto.', true);
        return;
    }

    if (imageFile && (!productImageExtensions[imageFile.type] || imageFile.size > maxProductImageSize)) {
        setStatus(dashboardStatus, 'La imagen debe ser JPG, PNG o WebP y no superar los 5 MB.', true);
        return;
    }

    const productId = formData.get('id').toString() || name;
    const existingProduct = products.find((product) => product.id === productId);
    let image = imageUrlInput.value.trim() || null;
    let uploadedImagePath = null;
    const submitButton = productForm.querySelector('[type="submit"]');
    submitButton.disabled = true;

    if (imageFile) {
        const safeName = name.normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '') || 'perfume';
        uploadedImagePath = `products/${safeName}-${Date.now()}.${productImageExtensions[imageFile.type]}`;
        const { error: uploadError } = await adminClient.storage
            .from(productImageBucket)
            .upload(uploadedImagePath, imageFile, {
                cacheControl: '3600',
                contentType: imageFile.type,
                upsert: false
            });

        if (uploadError) {
            submitButton.disabled = false;
            setStatus(dashboardStatus, 'No se pudo subir la imagen. Comprueba la migración y los permisos de Storage.', true);
            console.error('Error al subir la imagen del producto:', uploadError);
            return;
        }

        image = adminClient.storage.from(productImageBucket).getPublicUrl(uploadedImagePath).data.publicUrl;
    }

    const row = {
        id: productId,
        name,
        category: categories.length === 2 ? 'hombre/mujer' : categories[0],
        categories,
        description: formData.get('description').toString().trim(),
        image,
        price: priceValue ? Number(priceValue) : null,
        stock,
        active: productForm.elements.active.checked,
        deleted: false,
        updated_at: new Date().toISOString()
    };
    const { error } = await adminClient.from('store_products').upsert(row);
    submitButton.disabled = false;

    if (error) {
        if (uploadedImagePath) {
            const { error: cleanupError } = await adminClient.storage
                .from(productImageBucket)
                .remove([uploadedImagePath]);
            if (cleanupError) {
                setStatus(dashboardStatus, 'No se pudo guardar el producto y tampoco limpiar la imagen subida.', true);
                console.error('No se pudo limpiar la imagen subida tras fallar el guardado:', cleanupError);
            } else {
                setStatus(dashboardStatus, 'No se pudo guardar el producto. Comprueba si el nombre ya está en uso.', true);
            }
        } else {
            setStatus(dashboardStatus, 'No se pudo guardar el producto. Comprueba si el nombre ya está en uso.', true);
        }
        console.error('Error al guardar producto:', error);
        return;
    }

    const previousImagePath = getProductImagePath(existingProduct?.image);
    let saveMessage = 'Producto guardado.';
    if (previousImagePath && previousImagePath !== uploadedImagePath && image !== existingProduct.image) {
        const { error: removeError } = await adminClient.storage
            .from(productImageBucket)
            .remove([previousImagePath]);
        if (removeError) {
            saveMessage = 'Producto guardado, pero no se pudo eliminar la imagen anterior.';
            console.error('No se pudo eliminar la imagen anterior del producto:', removeError);
        }
    }

    setStatus(dashboardStatus, saveMessage);
    resetProductForm();
    await loadProducts();
});

const loadContent = async () => {
    const { data, error } = await adminClient
        .from('store_content')
        .select('key, value')
        .in('key', contentKeys);

    if (error) {
        setStatus(dashboardStatus, 'No se pudo cargar el contenido editable.', true);
        console.error('Error al cargar contenido:', error);
        return;
    }

    data.forEach((entry) => {
        if (contentKeys.includes(entry.key) && contentForm.elements[entry.key]) {
            contentForm.elements[entry.key].value = entry.value;
        }
    });
};

contentForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!contentForm.reportValidity()) {
        return;
    }

    const rows = contentKeys.map((key) => ({
        key,
        value: contentForm.elements[key].value.trim(),
        updated_at: new Date().toISOString()
    }));
    const { error } = await adminClient.from('store_content').upsert(rows);

    if (error) {
        setStatus(dashboardStatus, 'No se pudo guardar el contenido.', true);
        console.error('Error al guardar contenido:', error);
        return;
    }

    setStatus(dashboardStatus, 'Contenido guardado.');
});

const loadOrders = async () => {
    const { data, error } = await adminClient
        .from('store_orders')
        .select('id, customer_name, customer_email, customer_phone, customer_address, payment_receipt_path, status, total, items, created_at')
        .order('created_at', { ascending: false });

    if (error) {
        setStatus(dashboardStatus, 'No se pudieron consultar los pedidos.', true);
        console.error('Error al cargar pedidos:', error);
        return;
    }

    ordersList.replaceChildren();
    if (data.length === 0) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 11;
        cell.textContent = 'Todavía no hay pedidos registrados.';
        row.append(cell);
        ordersList.append(row);
        return;
    }

    data.forEach((order) => {
        const row = document.createElement('tr');
        const orderStatusLabels = {
            pending: 'Pendiente de confirmación',
            confirmed: 'Confirmado',
            dispatched: 'Despachado'
        };
        const missingContactData = [
            order.customer_name,
            order.customer_phone,
            order.customer_address
        ].some((value) => typeof value !== 'string' || value.trim() === '');
        const statusLabel = orderStatusLabels[order.status] || order.status;
        [
            order.id,
            new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(order.created_at)),
            order.customer_name,
            order.customer_email || '—',
            order.customer_phone || '—',
            order.customer_address || '—',
            missingContactData ? `${statusLabel} · revisar datos` : statusLabel,
            Array.isArray(order.items)
                ? order.items.map((item) => `${item.quantity || 1} × ${item.name || 'Producto'}`).join(', ')
                : '—',
            new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(Number(order.total))
        ].forEach((value) => {
            const cell = document.createElement('td');
            cell.textContent = value;
            row.append(cell);
        });

        const receiptCell = document.createElement('td');
        if (order.payment_receipt_path) {
            const receiptButton = document.createElement('button');
            receiptButton.type = 'button';
            receiptButton.textContent = 'Ver comprobante';
            receiptButton.addEventListener('click', () => {
                void openOrderReceipt(order.payment_receipt_path, receiptButton);
            });
            receiptCell.append(receiptButton);
        } else {
            receiptCell.textContent = 'No adjunto';
        }
        row.append(receiptCell);

        const actionsCell = document.createElement('td');
        if (order.status === 'pending' || order.status === 'confirmed') {
            const nextStatus = order.status === 'pending' ? 'confirmed' : 'dispatched';
            const actionButton = document.createElement('button');
            actionButton.type = 'button';
            actionButton.textContent = nextStatus === 'confirmed' ? 'Confirmar pedido' : 'Marcar despachado';
            actionButton.addEventListener('click', () => {
                void updateOrderStatus(order.id, nextStatus, actionButton);
            });
            actionsCell.append(actionButton);
        } else {
            actionsCell.textContent = 'Completado';
        }
        row.append(actionsCell);
        ordersList.append(row);
    });
};

const updateOrderStatus = async (orderId, nextStatus, button) => {
    button.disabled = true;
    const { error } = await adminClient.rpc('update_store_order_status', {
        p_order_id: orderId,
        p_status: nextStatus
    });

    if (error) {
        button.disabled = false;
        setStatus(dashboardStatus, 'No se pudo actualizar el estado del pedido.', true);
        console.error('Error al actualizar el estado del pedido:', error);
        return;
    }

    setStatus(dashboardStatus, nextStatus === 'confirmed' ? 'Pedido confirmado.' : 'Pedido marcado como despachado.');
    await loadOrders();
};

const openOrderReceipt = async (path, button) => {
    const receiptWindow = window.open('about:blank', '_blank');
    if (!receiptWindow) {
        setStatus(dashboardStatus, 'Permite las ventanas emergentes para abrir el comprobante.', true);
        return;
    }
    receiptWindow.opener = null;
    button.disabled = true;

    let result;
    try {
        result = await adminClient.storage
            .from('order-payment-receipts')
            .createSignedUrl(path, 120);
    } catch (error) {
        receiptWindow.close();
        button.disabled = false;
        setStatus(dashboardStatus, 'No se pudo abrir el comprobante.', true);
        console.error('Error al generar un enlace privado para el comprobante:', error);
        return;
    }

    button.disabled = false;
    if (result.error || !result.data?.signedUrl) {
        receiptWindow.close();
        setStatus(dashboardStatus, 'No se pudo abrir el comprobante.', true);
        console.error('Error al generar un enlace privado para el comprobante:', result.error);
        return;
    }

    receiptWindow.location.href = result.data.signedUrl;
};

const renderMessages = (container, messages, customerId) => {
    container.replaceChildren();
    messages.forEach((message) => {
        const item = document.createElement('article');
        item.className = `chat-message ${message.sender_id === customerId ? 'chat-message--customer' : 'chat-message--admin'}`;
        const body = document.createElement('div');
        body.textContent = message.body;
        const time = document.createElement('small');
        time.textContent = new Intl.DateTimeFormat('es-ES', { dateStyle: 'short', timeStyle: 'short' })
            .format(new Date(message.created_at));
        item.append(body, time);
        container.append(item);
    });
    container.scrollTop = container.scrollHeight;
};

const loadConversationMessages = async () => {
    if (!currentConversation) {
        return;
    }

    const { data, error } = await adminClient
        .from('store_messages')
        .select('id, sender_id, body, created_at')
        .eq('conversation_id', currentConversation.id)
        .order('created_at');

    if (error) {
        setStatus(dashboardStatus, 'No se pudieron cargar los mensajes.', true);
        console.error('Error al cargar mensajes:', error);
        return;
    }

    renderMessages(adminMessages, data, currentConversation.customer_id);
};

const selectConversation = async (conversation) => {
    currentConversation = conversation;
    unreadMessagesByConversation.delete(conversation.id);
    updateUnreadMessageBadge();
    document.querySelector('[data-chat-empty]').hidden = true;
    adminChatForm.hidden = false;
    conversationList.querySelectorAll('[data-conversation-id]').forEach((button) => {
        button.setAttribute('aria-current', String(button.dataset.conversationId === conversation.id));
        if (button.dataset.conversationId === conversation.id) {
            button.querySelector('.conversation-unread-badge')?.remove();
        }
    });

    if (messageChannel) {
        await adminClient.removeChannel(messageChannel);
    }

    await loadConversationMessages();
    messageChannel = adminClient
        .channel(`admin-chat-${conversation.id}`)
        .on('postgres_changes', {
            event: 'INSERT',
            schema: 'public',
            table: 'store_messages',
            filter: `conversation_id=eq.${conversation.id}`
        }, loadConversationMessages)
        .subscribe();
};

const loadConversations = async () => {
    const { data, error } = await adminClient
        .from('store_conversations')
        .select('id, customer_id, customer_name, customer_email, updated_at')
        .order('updated_at', { ascending: false });

    if (error) {
        setStatus(dashboardStatus, 'No se pudo cargar la bandeja del chat.', true);
        console.error('Error al cargar conversaciones:', error);
        return;
    }

    conversations = data;
    conversationList.replaceChildren();
    if (data.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'empty-state';
        empty.textContent = 'Todavía no hay conversaciones.';
        conversationList.append(empty);
        return;
    }

    data.forEach((conversation) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'conversation-button';
        button.dataset.conversationId = conversation.id;
        button.setAttribute('aria-current', String(currentConversation?.id === conversation.id));
        const name = document.createElement('strong');
        name.textContent = conversation.customer_name;
        const email = document.createElement('span');
        email.textContent = conversation.customer_email;
        button.append(name, email);
        const unreadCount = unreadMessagesByConversation.get(conversation.id) || 0;
        if (unreadCount > 0) {
            const badge = document.createElement('span');
            badge.className = 'conversation-unread-badge';
            badge.textContent = unreadCount > 9 ? '9+' : String(unreadCount);
            badge.setAttribute('aria-label', `${unreadCount} mensajes sin leer`);
            button.append(badge);
        }
        button.addEventListener('click', () => selectConversation(conversation));
        conversationList.append(button);
    });
};

const startAdminMessageNotifications = () => {
    if (!adminClient || !currentAdmin) {
        return;
    }
    if (messageNotificationChannel) {
        void adminClient.removeChannel(messageNotificationChannel);
    }

    messageNotificationChannel = adminClient
        .channel('admin-message-notifications')
        .on('postgres_changes', {
            event: 'INSERT',
            schema: 'public',
            table: 'store_messages'
        }, (payload) => {
            const message = payload.new;
            if (!currentAdmin || message.sender_id === currentAdmin.id) {
                return;
            }

            const chatPanel = document.querySelector('[data-panel="chat"]');
            const isViewingConversation = !document.hidden
                && !chatPanel.hidden
                && currentConversation?.id === message.conversation_id;
            if (!isViewingConversation) {
                const unreadCount = unreadMessagesByConversation.get(message.conversation_id) || 0;
                unreadMessagesByConversation.set(message.conversation_id, unreadCount + 1);
                updateUnreadMessageBadge();
                void loadConversations();
            }

            if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
                try {
                    const notification = new Notification('Nuevo mensaje en Dubai Essences', {
                        body: 'Un cliente ha escrito en el chat.',
                        tag: `admin-chat-${message.conversation_id}`
                    });
                    notification.onclick = () => {
                        window.focus();
                        setActiveTab('chat');
                        const conversation = conversations.find((item) => item.id === message.conversation_id);
                        if (conversation) {
                            void selectConversation(conversation);
                        }
                    };
                } catch (error) {
                    console.error('No se pudo mostrar la notificación de un mensaje:', error);
                }
            }
        })
        .subscribe((connectionStatus) => {
            if (connectionStatus === 'CHANNEL_ERROR' || connectionStatus === 'TIMED_OUT') {
                setStatus(dashboardStatus, 'No se están recibiendo avisos de nuevos mensajes en tiempo real.', true);
            }
        });
};

adminChatForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = adminChatForm.elements.body.value.trim();
    if (!body || !currentConversation) {
        return;
    }

    const submitButton = adminChatForm.querySelector('[type="submit"]');
    submitButton.disabled = true;
    const { error } = await adminClient.from('store_messages').insert({
        conversation_id: currentConversation.id,
        sender_id: currentAdmin.id,
        body
    });
    submitButton.disabled = false;

    if (error) {
        setStatus(dashboardStatus, 'No se pudo enviar la respuesta.', true);
        console.error('Error al enviar respuesta:', error);
        return;
    }

    adminChatForm.reset();
    await loadConversationMessages();
    await loadConversations();
});

loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!adminClient) {
        setStatus(loginStatus, 'La conexión con Supabase no está configurada.', true);
        return;
    }

    const submitButton = loginForm.querySelector('[type="submit"]');
    submitButton.disabled = true;
    const formData = new FormData(loginForm);
    const { data, error } = await adminClient.auth.signInWithPassword({
        email: formData.get('email').toString().trim().toLowerCase(),
        password: formData.get('password').toString()
    });
    submitButton.disabled = false;

    if (error) {
        setStatus(loginStatus, 'No se pudo iniciar sesión. Revisa tus credenciales y la confirmación del email.', true);
        console.error('Error en el acceso administrativo:', error);
        return;
    }

    await authorizeAdmin(data.user);
});

signOutButton.addEventListener('click', async () => {
    const { error } = await adminClient.auth.signOut();
    if (error) {
        setStatus(dashboardStatus, 'No se pudo cerrar la sesión.', true);
        console.error('Error al cerrar sesión administrativa:', error);
        return;
    }

    currentAdmin = null;
    authenticatedUser = null;
    currentConversation = null;
    if (conversationChannel) {
        await adminClient.removeChannel(conversationChannel);
        conversationChannel = null;
    }
    if (orderChannel) {
        await adminClient.removeChannel(orderChannel);
        orderChannel = null;
    }
    if (messageChannel) {
        await adminClient.removeChannel(messageChannel);
        messageChannel = null;
    }
    if (messageNotificationChannel) {
        await adminClient.removeChannel(messageNotificationChannel);
        messageNotificationChannel = null;
    }
    unreadMessagesByConversation.clear();
    conversations = [];
    updateUnreadMessageBadge();
    showLogin('Sesión cerrada.');
});

if (adminClient) {
    adminClient.auth.getSession().then(({ data, error }) => {
        if (error) {
            setStatus(loginStatus, 'No se pudo comprobar la sesión.', true);
            console.error('Error al recuperar la sesión administrativa:', error);
            return;
        }
        if (data.session) {
            authorizeAdmin(data.session.user);
        }
    });
}
