import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';

async function loadLocalEnvironment() {
  for (const filename of ['.env.local', '.env']) {
    try {
      const contents = await readFile(path.join(process.cwd(), filename), 'utf8');
      for (const line of contents.split(/\r?\n/)) {
        const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
        if (!match || process.env[match[1]] !== undefined) continue;
        const value = match[2].replace(/^['"]|['"]$/g, '');
        process.env[match[1]] = value;
      }
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

await loadLocalEnvironment();

const supabaseUrl = (process.env.SUPABASE_URL || '')
  .replace(/\/rest\/v1\/?$/, '')
  .replace(/\/$/, '');
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const bucketName = process.env.SUPABASE_PROJECT_BUCKET || 'project-images';

if (!supabaseUrl || supabaseUrl.includes('your-project')) {
  throw new Error('Set SUPABASE_URL to https://YOUR_PROJECT_REF.supabase.co before running migration.');
}
if (!serviceRoleKey || serviceRoleKey.includes('replace-with')) {
  throw new Error('Set SUPABASE_SERVICE_ROLE_KEY to the Supabase service-role key before running migration.');
}

const supabase = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });
const projects = JSON.parse(await readFile(path.join(process.cwd(), 'data', 'projects.json'), 'utf8'));

for (const project of projects) {
  const filename = path.basename(project.image);
  const sourcePath = path.join(process.cwd(), 'uploads', filename);
  const imageBuffer = await readFile(sourcePath);
  const mimeType = filename.endsWith('.png')
    ? 'image/png'
    : filename.endsWith('.webp')
      ? 'image/webp'
      : 'image/jpeg';

  const { error: uploadError } = await supabase.storage
    .from(bucketName)
    .upload(filename, imageBuffer, { contentType: mimeType, upsert: true });
  if (uploadError) throw uploadError;

  const { data: publicUrlData } = supabase.storage.from(bucketName).getPublicUrl(filename);
  const { error: projectError } = await supabase
    .from('projects')
    .upsert({
      id: project.id,
      title: project.title,
      tag: project.tag,
      description: project.description,
      date: project.date,
      tool: project.tool,
      type: project.type,
      status: project.status,
      category: project.category,
      image: publicUrlData.publicUrl,
      image_alt: project.imageAlt || '',
      link: project.link || '',
      published: project.published !== false,
      created_at: project.createdAt || new Date().toISOString()
    }, { onConflict: 'id' });
  if (projectError) throw projectError;

  console.log(`Migrated ${project.title}`);
}

console.log(`Migration complete: ${projects.length} project(s).`);
