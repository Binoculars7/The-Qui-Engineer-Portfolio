import crypto from 'node:crypto';
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';

const root = path.dirname(fileURLToPath(import.meta.url));
const storageDirectory = process.env.STORAGE_DIR || root;
const dataDirectory = path.join(storageDirectory, 'data');
const uploadsDirectory = path.join(storageDirectory, 'uploads');
const projectsFile = path.join(dataDirectory, 'projects.json');
const sessionLifetime = 8 * 60 * 60 * 1000;
const allowedCategories = new Set(['mechanical', 'simulation']);
const sessions = new Map();
const loginAttempts = new Map();
const adminPassword = process.env.ADMIN_PASSWORD;
const isProduction = process.env.NODE_ENV === 'production';
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun && (!adminPassword || adminPassword.length < 12)) {
  throw new Error('Set ADMIN_PASSWORD to a value of at least 12 characters before starting the server.');
}

let projects = [];
let saveQueue = Promise.resolve();

if (isDirectRun) {
  await mkdir(dataDirectory, { recursive: true });
  await mkdir(uploadsDirectory, { recursive: true });

  const bundledProjectsFile = path.join(root, 'data', 'projects.json');
  const bundledUploadsDirectory = path.join(root, 'uploads');

  try {
    await readFile(projectsFile, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try {
      await copyFile(bundledProjectsFile, projectsFile);
    } catch (copyError) {
      if (copyError.code !== 'ENOENT') throw copyError;
      await writeFile(projectsFile, '[]\n', 'utf8');
    }
  }

  try {
    await readFile(path.join(uploadsDirectory, 'resume.pdf'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try {
      await copyFile(path.join(bundledUploadsDirectory, 'resume.pdf'), path.join(uploadsDirectory, 'resume.pdf'));
    } catch (copyError) {
      if (copyError.code !== 'ENOENT') throw copyError;
    }
  }

  projects = JSON.parse(await readFile(projectsFile, 'utf8'));
}

function saveProjects() {
  const contents = `${JSON.stringify(projects, null, 2)}\n`;
  const temporaryFile = `${projectsFile}.${crypto.randomUUID()}.tmp`;
  saveQueue = saveQueue.then(async () => {
    await writeFile(temporaryFile, contents, 'utf8');
    await rename(temporaryFile, projectsFile);
  });
  return saveQueue;
}

function cookieValue(request, name) {
  const pair = request.headers.cookie?.split(';').map(value => value.trim())
    .find(value => value.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : '';
}

function adminSession(request) {
  const token = cookieValue(request, 'qui_admin_session');
  const expiresAt = sessions.get(token);
  if (!expiresAt || expiresAt <= Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function requireAdmin(request, response, next) {
  if (!adminSession(request)) return response.status(401).json({ error: 'Please sign in again.' });
  next();
}

function passwordMatches(value) {
  const digest = input => crypto.createHash('sha256').update(input).digest();
  return crypto.timingSafeEqual(digest(value), digest(adminPassword));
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
    if (!acceptedTypes.has(file.mimetype)) {
      const error = new Error('Upload a JPG, PNG, or WebP image.');
      error.status = 400;
      return callback(error);
    }
    callback(null, true);
  }
});

const app = express();
app.disable('x-powered-by');
app.use((request, response, next) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('X-Frame-Options', 'DENY');
  next();
});
app.use(express.json({ limit: '32kb' }));

app.get('/api/health', (request, response) => response.json({ ok: true }));
app.get('/', (request, response) => response.sendFile(path.join(root, 'indexs.html')));
app.get('/indexs.html', (request, response) => response.sendFile(path.join(root, 'indexs.html')));
app.get('/admin.html', (request, response) => response.sendFile(path.join(root, 'admin.html')));
app.use('/images', express.static(path.join(root, 'images'), { index: false, dotfiles: 'deny' }));
app.get('/uploads/resume.pdf', async (request, response, next) => {
  try {
    const resume = await readFile(path.join(uploadsDirectory, 'resume.pdf'));
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader('Content-Disposition', 'attachment; filename="resume.pdf"');
    response.send(resume);
  } catch (error) {
    next(error);
  }
});
app.use('/uploads', express.static(uploadsDirectory, { index: false, dotfiles: 'deny' }));

app.get('/api/projects', (request, response) => {
  response.json(projects.filter(project => project.published));
});

app.post('/api/admin/login', (request, response) => {
  const address = request.ip;
  const attempt = loginAttempts.get(address);
  if (attempt && attempt.expiresAt > Date.now() && attempt.count >= 8) {
    return response.status(429).json({ error: 'Too many sign-in attempts. Try again in 15 minutes.' });
  }

  const password = typeof request.body?.password === 'string' ? request.body.password : '';
  if (!passwordMatches(password)) {
    const current = attempt && attempt.expiresAt > Date.now() ? attempt : { count: 0, expiresAt: Date.now() + 15 * 60 * 1000 };
    current.count += 1;
    loginAttempts.set(address, current);
    return response.status(401).json({ error: 'Password is incorrect.' });
  }

  loginAttempts.delete(address);
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + sessionLifetime);
  const secure = isProduction ? '; Secure' : '';
  response.setHeader('Set-Cookie', `qui_admin_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessionLifetime / 1000}${secure}`);
  response.json({ authenticated: true });
});

app.post('/api/admin/logout', (request, response) => {
  sessions.delete(cookieValue(request, 'qui_admin_session'));
  response.setHeader('Set-Cookie', 'qui_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  response.json({ authenticated: false });
});

app.get('/api/admin/session', (request, response) => response.json({ authenticated: adminSession(request) }));

app.get('/api/admin/storage', requireAdmin, async (request, response, next) => {
  try {
    const testFile = path.join(storageDirectory, '.storage-write-test');
    await writeFile(testFile, 'ok', 'utf8');
    await unlink(testFile).catch(() => {});
    response.json({
      configured: Boolean(process.env.STORAGE_DIR),
      persistentPath: storageDirectory,
      projectsFile,
      uploadsDirectory,
      writeTestPassed: true
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/admin/projects', requireAdmin, (request, response) => response.json(projects));

app.post('/api/admin/projects', requireAdmin, imageUpload.single('image'), async (request, response, next) => {
  try {
    const fields = ['title', 'tag', 'description', 'date', 'tool', 'type', 'status'];
    const values = Object.fromEntries(fields.map(field => [field, String(request.body[field] || '').trim()]));
    const category = String(request.body.category || '');
    const link = String(request.body.link || '').trim();
    const imageAlt = String(request.body.imageAlt || '').trim();

    if (!request.file) return response.status(400).json({ error: 'Choose a project image.' });
    if (!allowedCategories.has(category)) return response.status(400).json({ error: 'Choose one of the listed project categories.' });
    if (fields.some(field => !values[field])) return response.status(400).json({ error: 'Complete all required project fields.' });
    if (values.title.length > 120 || values.tag.length > 80 || values.description.length > 1200) {
      return response.status(400).json({ error: 'Title, tag, or description is too long.' });
    }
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
    const filename = `${id}.${extension}`;
    await writeFile(path.join(uploadsDirectory, filename), request.file.buffer, { flag: 'wx' });
    const project = {
      id,
      ...values,
      category,
      image: `/uploads/${filename}`,
      imageAlt: imageAlt.slice(0, 160),
      link,
      published: true,
      createdAt: new Date().toISOString()
    };

    projects.push(project);
    try {
      await saveProjects();
    } catch (error) {
      projects = projects.filter(item => item.id !== id);
      await unlink(path.join(uploadsDirectory, filename)).catch(() => {});
      throw error;
    }
    response.status(201).json(project);
  } catch (error) {
    next(error);
  }
});

app.patch('/api/admin/projects/:id', requireAdmin, imageUpload.single('image'), async (request, response, next) => {
  try {
    const project = projects.find(item => item.id === request.params.id);
    if (!project) return response.status(404).json({ error: 'Project not found.' });

    if (typeof request.body?.published === 'boolean' && Object.keys(request.body).length === 1) {
      project.published = request.body.published;
      await saveProjects();
      return response.json(project);
    }

    const fields = ['title', 'tag', 'description', 'date', 'tool', 'type', 'status'];
    const values = Object.fromEntries(fields.map(field => [field, String(request.body[field] || '').trim()]));
    const category = String(request.body.category || '').trim();
    const link = String(request.body.link || '').trim();

    if (fields.some(field => !values[field]) || !category) {
      return response.status(400).json({ error: 'Complete all required project fields.' });
    }
    if (!allowedCategories.has(category)) {
      return response.status(400).json({ error: 'Choose one of the listed project categories.' });
    }

    let previousImage = '';
    if (request.file) {
      const extension = imageType(request.file.buffer);
      if (!extension) return response.status(400).json({ error: 'The selected file is not a supported image.' });
      previousImage = project.image;
      const filename = `${crypto.randomUUID()}.${extension}`;
      await writeFile(path.join(uploadsDirectory, filename), request.file.buffer, { flag: 'wx' });
      project.image = `/uploads/${filename}`;
    }

    Object.assign(project, values, {
      category,
      link,
      imageAlt: String(request.body.imageAlt || '').trim().slice(0, 160)
    });

    try {
      await saveProjects();
    } catch (error) {
      if (previousImage) {
        await unlink(path.join(uploadsDirectory, path.basename(project.image))).catch(() => {});
        project.image = previousImage;
      }
      throw error;
    }

    if (previousImage) await unlink(path.join(uploadsDirectory, path.basename(previousImage))).catch(() => {});
    response.json(project);
  } catch (error) {
    next(error);
  }
});

app.delete('/api/admin/projects/:id', requireAdmin, async (request, response, next) => {
  try {
    const index = projects.findIndex(item => item.id === request.params.id);
    if (index < 0) return response.status(404).json({ error: 'Project not found.' });
    const [project] = projects.splice(index, 1);
    await saveProjects();
    await unlink(path.join(uploadsDirectory, path.basename(project.image))).catch(() => {});
    response.json({ deleted: true });
  } catch (error) {
    next(error);
  }
});

app.use((error, request, response, next) => {
  if (response.headersSent) return next(error);
  const status = error instanceof multer.MulterError ? 400 : error.status || 500;
  response.status(status).json({ error: error.message || 'The request could not be completed.' });
});

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || (isProduction ? '0.0.0.0' : '127.0.0.1');

if (isDirectRun) {
  app.listen(port, host, () => console.log(`Qui Engineering portfolio listening on ${host}:${port}`));
}

export default app;