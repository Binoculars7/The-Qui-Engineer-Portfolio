import crypto from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import express from 'express';
import multer from 'multer';
import { createClient } from '@supabase/supabase-js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const adminPassword = process.env.ADMIN_PASSWORD;
const sessionSecret = process.env.SESSION_SECRET || crypto.createHash('sha256').update(adminPassword || '').digest('hex');
const sessionLifetime = 8 * 60 * 60;
const bucketName = process.env.SUPABASE_PROJECT_BUCKET || 'project-images';

if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.warn('Supabase environment variables are not configured.');
}

let supabase = null;
if (supabaseUrl && supabaseServiceRoleKey) {
  try {
    const normalizedUrl = supabaseUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');
    supabase = createClient(normalizedUrl, supabaseServiceRoleKey, { auth: { persistSession: false } });
  } catch (error) {
    console.error('Supabase initialization failed:', error.message);
  }
}

function cookieValue(request, name) {
  const pair = request.headers.cookie?.split(';').map(value => value.trim())
    .find(value => value.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : '';
}

function makeSession() {
  const random = crypto.randomBytes(32).toString('hex');
  const signature = crypto.createHmac('sha256', sessionSecret).update(random).digest('hex');
  return `${random}.${signature}`;
}

function validSession(request) {
  const token = cookieValue(request, 'qui_admin_session');
  const [random, signature] = token.split('.');
  if (!random || !signature) return false;
  const expected = crypto.createHmac('sha256', sessionSecret).update(random).digest('hex');
  return signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

function requireAdmin(request, response, next) {
  if (!validSession(request)) return response.status(401).json({ error: 'Please sign in again.' });
  next();
}

function requireSupabase(request, response, next) {
  if (!supabase) return response.status(503).json({ error: 'Supabase is not configured.' });
  next();
}

function passwordMatches(value) {
  if (!adminPassword) return false;
  const supplied = crypto.createHash('sha256').update(String(value)).digest();
  const expected = crypto.createHash('sha256').update(adminPassword).digest();
  return crypto.timingSafeEqual(supplied, expected);
}

function imageType(buffer) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter(request, file, callback) {
    const acceptedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!acceptedTypes.has(file.mimetype)) return callback(new Error('Upload a JPG, PNG, or WebP image.'));
    callback(null, true);
  }
});

app.use((request, response, next) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('X-Frame-Options', 'DENY');
  next();
});

app.get('/api/health', (request, response) => response.json({
  ok: true,
  supabaseConfigured: Boolean(supabase),
  adminPasswordConfigured: Boolean(adminPassword)
}));

app.get('/api/projects', requireSupabase, async (request, response, next) => {
  try {
    const { data, error } = await supabase
      .from('projects')
      .select('*')
      .eq('published', true)
      .order('created_at', { ascending: false });
    if (error) throw error;
    response.json(data.map(project => ({
      id: project.id,
      title: project.title,
      tag: project.tag,
      description: project.description,
      date: project.date,
      tool: project.tool,
      type: project.type,
      status: project.status,
      category: project.category,
      image: project.image,
      imageAlt: project.image_alt || '',
      link: project.link || '',
      published: project.published,
      createdAt: project.created_at
    })));
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/login', (request, response) => {
  if (!adminPassword) {
    return response.status(503).json({ error: 'ADMIN_PASSWORD is not configured on the server.' });
  }

  const password = typeof request.body?.password === 'string' ? request.body.password : '';
  if (!passwordMatches(password)) return response.status(401).json({ error: 'Password is incorrect.' });

  const token = makeSession();
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  response.setHeader('Set-Cookie', `qui_admin_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessionLifetime}${secure}`);
  response.json({ authenticated: true });
});

app.post('/api/admin/logout', (request, response) => {
  response.setHeader('Set-Cookie', 'qui_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  response.json({ authenticated: false });
});

app.get('/api/admin/session', (request, response) => response.json({ authenticated: validSession(request) }));

app.get('/api/admin/storage', requireAdmin, requireSupabase, async (request, response) => {
  const { error } = await supabase.storage.from(bucketName).list('', { limit: 1 });
  response.json({ configured: true, bucket: bucketName, writeTestPassed: !error, error: error?.message });
});

app.get('/api/admin/projects', requireAdmin, requireSupabase, async (request, response, next) => {
  try {
    const { data, error } = await supabase
      .from('projects')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    response.json(data.map(project => ({
      id: project.id,
      title: project.title,
      tag: project.tag,
      description: project.description,
      date: project.date,
      tool: project.tool,
      type: project.type,
      status: project.status,
      category: project.category,
      image: project.image,
      imageAlt: project.image_alt || '',
      link: project.link || '',
      published: project.published,
      createdAt: project.created_at
    })));
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/projects', requireAdmin, requireSupabase, imageUpload.single('image'), async (request, response, next) => {
  try {
    const fields = ['title', 'tag', 'description', 'date', 'tool', 'type', 'status'];
    const values = Object.fromEntries(fields.map(field => [field, String(request.body[field] || '').trim()]));
    const category = String(request.body.category || '');
    const link = String(request.body.link || '').trim();
    const imageAlt = String(request.body.imageAlt || '').trim();

    if (!request.file) return response.status(400).json({ error: 'Choose a project image.' });
    if (!['mechanical', 'simulation'].includes(category)) return response.status(400).json({ error: 'Choose a valid project category.' });
    if (fields.some(field => !values[field])) return response.status(400).json({ error: 'Complete all required project fields.' });

    if (link) {
      try {
        if (!['http:', 'https:'].includes(new URL(link).protocol)) throw new Error();
      } catch {
        return response.status(400).json({ error: 'Project link must be a valid HTTP or HTTPS URL.' });
      }
    }

    const extension = imageType(request.file.buffer);
    if (!extension) return response.status(400).json({ error: 'The selected file is not a supported image.' });

    const id = crypto.randomUUID();
    const objectName = `${id}.${extension}`;
    const { error: uploadError } = await supabase.storage.from(bucketName).upload(objectName, request.file.buffer, {
      contentType: request.file.mimetype,
      upsert: false
    });
    if (uploadError) throw uploadError;

    const { data: publicUrlData } = supabase.storage.from(bucketName).getPublicUrl(objectName);
    const project = {
      id,
      title: values.title,
      tag: values.tag,
      description: values.description,
      date: values.date,
      tool: values.tool,
      type: values.type,
      status: values.status,
      category,
      image: publicUrlData.publicUrl,
      image_alt: imageAlt,
      link,
      published: true
    };

    const { data, error: insertError } = await supabase
      .from('projects')
      .insert(project)
      .select()
      .single();
    if (insertError) {
      await supabase.storage.from(bucketName).remove([objectName]);
      throw insertError;
    }

    response.status(201).json({
      id: data.id,
      title: data.title,
      tag: data.tag,
      description: data.description,
      date: data.date,
      tool: data.tool,
      type: data.type,
      status: data.status,
      category: data.category,
      image: data.image,
      imageAlt: data.image_alt || '',
      link: data.link || '',
      published: data.published,
      createdAt: data.created_at
    });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/projects/:id', requireAdmin, requireSupabase, imageUpload.single('image'), async (request, response, next) => {
  try {
    if (typeof request.body?.published === 'boolean' && Object.keys(request.body).length === 1) {
      const { data, error } = await supabase
        .from('projects')
        .update({ published: request.body.published })
        .eq('id', request.params.id)
        .select()
        .single();
      if (error) throw error;
      return response.json(data);
    }

    const fields = ['title', 'tag', 'description', 'date', 'tool', 'type', 'status'];
    const values = Object.fromEntries(fields.map(field => [field, String(request.body[field] || '').trim()]));
    const category = String(request.body.category || '').trim();
    const link = String(request.body.link || '').trim();
    const imageAlt = String(request.body.imageAlt || '').trim();

    if (fields.some(field => !values[field]) || !category) {
      return response.status(400).json({ error: 'Complete all required project fields.' });
    }
    if (!['mechanical', 'simulation'].includes(category)) {
      return response.status(400).json({ error: 'Choose a valid project category.' });
    }
    if (link) {
      try {
        if (!['http:', 'https:'].includes(new URL(link).protocol)) throw new Error();
      } catch {
        return response.status(400).json({ error: 'Project link must be a valid HTTP or HTTPS URL.' });
      }
    }

    const { data: existing, error: readError } = await supabase
      .from('projects')
      .select('image')
      .eq('id', request.params.id)
      .single();
    if (readError) throw readError;

    const update = {
      ...values,
      category,
      image_alt: imageAlt,
      link
    };
    let newObjectName = '';

    if (request.file) {
      const extension = imageType(request.file.buffer);
      if (!extension) return response.status(400).json({ error: 'The selected file is not a supported image.' });
      newObjectName = `${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage.from(bucketName).upload(newObjectName, request.file.buffer, {
        contentType: request.file.mimetype,
        upsert: false
      });
      if (uploadError) throw uploadError;
      const { data: publicUrlData } = supabase.storage.from(bucketName).getPublicUrl(newObjectName);
      update.image = publicUrlData.publicUrl;
    }

    const { data, error } = await supabase
      .from('projects')
      .update(update)
      .eq('id', request.params.id)
      .select()
      .single();
    if (error) {
      if (newObjectName) await supabase.storage.from(bucketName).remove([newObjectName]);
      throw error;
    }

    if (newObjectName && existing?.image) {
      const oldObjectName = decodeURIComponent(existing.image.split(`/object/public/${bucketName}/`).pop()).split('?')[0];
      if (oldObjectName) await supabase.storage.from(bucketName).remove([oldObjectName]);
    }

    response.json(data);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/projects/:id', requireAdmin, requireSupabase, async (request, response, next) => {
  try {
    const { data: project, error: readError } = await supabase
      .from('projects')
      .select('image')
      .eq('id', request.params.id)
      .single();
    if (readError) throw readError;

    const { error: deleteError } = await supabase.from('projects').delete().eq('id', request.params.id);
    if (deleteError) throw deleteError;

    if (project?.image) {
      const objectName = decodeURIComponent(project.image.split(`/object/public/${bucketName}/`).pop()).split('?')[0];
      if (objectName) await supabase.storage.from(bucketName).remove([objectName]);
    }

    response.json({ deleted: true });
  } catch (error) {
    next(error);
  }
});

app.use((error, request, response, next) => {
  if (response.headersSent) return next(error);
  if (error instanceof multer.MulterError) return response.status(400).json({ error: error.message });
  console.error(error);
  response.status(error.status || 500).json({ error: error.message || 'The request could not be completed.' });
});

export default function handler(request, response) {
  return app(request, response);
}
