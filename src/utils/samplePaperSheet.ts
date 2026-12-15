/**
 * Generates a realistic, high-contrast Cambridge A2 Key Reading Part 1 paper exam page
 * as a PNG data URL so demo testers can test the live Gemini Vision Scan pipeline
 * with a single click without preparing an external scan image.
 */
export function generateSamplePaperExamPng(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1100;
  canvas.height = 1480;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ tạo trang đề mẫu.');
  }

  // Paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer print frame
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, canvas.width - 72, canvas.height - 72);

  // Header band
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px Georgia, serif';
  ctx.fillText('CAMBRIDGE ENGLISH — A2 KEY (PAPER-BASED SAMPLE)', 72, 92);

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 22px Arial, sans-serif';
  ctx.fillText('Reading and Writing · Part 1', 72, 134);

  // Intentional paper-only rubric instruction for Gemini Vision to detect & strip
  ctx.fillStyle = '#1e293b';
  ctx.font = 'italic 20px Arial, sans-serif';
  ctx.fillText('Questions 1 – 3', 72, 174);
  ctx.font = '20px Arial, sans-serif';
  ctx.fillText(
    'For each question, choose the correct answer. Mark the correct letter A, B or C on your answer sheet.',
    72,
    206
  );

  // Divider line
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(72, 228);
  ctx.lineTo(1028, 228);
  ctx.stroke();

  const items = [
    {
      num: '1',
      cardTitle: 'SCHOOL LIBRARY NOTICE',
      cardLines: [
        'All library books must be returned',
        'by Friday 4 p.m. before the holiday.',
        'Students with late books cannot borrow',
        'new ones next term.',
      ],
      options: [
        'A. The library is closed until Friday afternoon.',
        'B. Students must bring books back before the holiday.',
        'C. You can borrow extra books for the school holiday.',
      ],
    },
    {
      num: '2',
      cardTitle: 'TEXT MESSAGE — FROM MAYA',
      cardLines: [
        'Hi Sam, the 5:15 bus is cancelled.',
        'My dad can drive us to football practice,',
        'so meet outside my house at 5:00 instead',
        'of the bus stop.',
      ],
      options: [
        'A. Sam should wait at the bus stop at 5:00.',
        'B. Football practice has been cancelled today.',
        'C. Maya wants Sam to come to her house for a lift.',
      ],
    },
    {
      num: '3',
      cardTitle: 'CITY MUSEUM CAFE',
      cardLines: [
        'HOT LUNCHES SERVED 12:00 – 14:30',
        'Sandwiches and drinks available all day.',
        '10% discount for museum ticket holders.',
      ],
      options: [
        'A. Visitors with museum tickets pay less at the cafe.',
        'B. Hot lunches are served all day at the cafe.',
        'C. You cannot buy drinks after 14:30.',
      ],
    },
  ];

  let y = 266;
  for (const item of items) {
    // Question number
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 22px Arial, sans-serif';
    ctx.fillText(item.num, 72, y + 26);

    // Notice Box on Left
    const boxX = 112;
    const boxW = 430;
    const boxH = 190;
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(boxX, y, boxW, boxH);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.strokeRect(boxX, y, boxW, boxH);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 17px Courier New, monospace';
    ctx.fillText(item.cardTitle, boxX + 18, y + 34);

    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(boxX + 18, y + 48);
    ctx.lineTo(boxX + boxW - 18, y + 48);
    ctx.stroke();

    ctx.fillStyle = '#1e293b';
    ctx.font = '16px Courier New, monospace';
    item.cardLines.forEach((line, idx) => {
      ctx.fillText(line, boxX + 18, y + 80 + idx * 27);
    });

    // Options on Right (with A., B., C. prefixes so Gemini strips them cleanly)
    const optX = 576;
    ctx.fillStyle = '#0f172a';
    ctx.font = '19px Arial, sans-serif';
    item.options.forEach((opt, idx) => {
      const optY = y + 34 + idx * 58;
      // Wrap simple long option lines cleanly at ~44 chars
      if (opt.length > 44) {
        const splitIdx = opt.lastIndexOf(' ', 44);
        ctx.fillText(opt.slice(0, splitIdx), optX, optY);
        ctx.fillText('    ' + opt.slice(splitIdx + 1), optX, optY + 24);
      } else {
        ctx.fillText(opt, optX, optY);
      }
    });

    y += 245;
  }

  // Paper footer reminder (another paper-based instruction)
  ctx.fillStyle = '#475569';
  ctx.font = 'bold 17px Arial, sans-serif';
  ctx.fillText(
    'Remember to transfer all your answers onto the separate answer sheet using a pencil.',
    72,
    1395
  );
  ctx.font = '15px Arial, sans-serif';
  ctx.fillText('Page 2 · Turn over ►', 890, 1422);

  return canvas.toDataURL('image/png');
}

/**
 * Generates a realistic Cambridge A2 Key Writing Part 7 paper exam sheet with
 * 3 distinct illustrated story picture panels so testers can verify automatic
 * 3-picture cropping + paper rubric sanitization in 1 click.
 */
export function generateSamplePart7PaperPng(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 980;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Trình duyệt không hỗ trợ tạo trang đề mẫu Part 7.');
  }

  // Crisp paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, canvas.width - 64, canvas.height - 64);

  // Header
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 26px Georgia, serif';
  ctx.fillText('CAMBRIDGE ENGLISH — A2 KEY (PAPER-BASED SAMPLE)', 68, 86);

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 22px Arial, sans-serif';
  ctx.fillText('Reading and Writing · Part 7', 68, 126);

  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 20px Arial, sans-serif';
  ctx.fillText('Question 32', 68, 166);

  ctx.font = '20px Arial, sans-serif';
  ctx.fillText('Look at the three pictures.', 68, 200);
  ctx.fillText('Write the story shown in the pictures.', 68, 230);
  ctx.fillText('Write 35 words or more. Write the story on your answer sheet.', 68, 260);

  // 3 distinct framed illustration panels (side by side)
  const panelY = 305;
  const panelW = 324;
  const panelH = 320;
  const gap = 46;
  const startX = 68;

  // Helper to draw simple clean editorial vector scenes on canvas
  const drawFrame = (x: number, y: number, w: number, h: number, label: string) => {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, h);

    // Panel number badge inside top-left
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x, y, 36, 32);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 18px Arial, sans-serif';
    ctx.fillText(label, x + 12, y + 23);
  };

  // --- PANEL 1: Sunny park picnic setup ---
  const x1 = startX;
  drawFrame(x1, panelY, panelW, panelH, '1');
  // Sky & Grass
  ctx.fillStyle = '#e0f2fe';
  ctx.fillRect(x1 + 3, panelY + 3, panelW - 6, 175);
  ctx.fillStyle = '#bbf7d0';
  ctx.fillRect(x1 + 3, panelY + 178, panelW - 6, panelH - 181);
  // Redraw badge over sky
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(x1, panelY, 36, 32);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px Arial, sans-serif';
  ctx.fillText('1', x1 + 12, panelY + 23);
  // Sun
  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.arc(x1 + 265, panelY + 58, 28, 0, Math.PI * 2);
  ctx.fill();
  // Picnic blanket
  ctx.fillStyle = '#f87171';
  ctx.fillRect(x1 + 82, panelY + 225, 160, 56);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.strokeRect(x1 + 88, panelY + 231, 148, 44);
  // Basket
  ctx.fillStyle = '#b45309';
  ctx.fillRect(x1 + 135, panelY + 206, 54, 34);
  // Two stick-figure friends smiling
  const drawPerson = (px: number, py: number, shirt: string) => {
    ctx.fillStyle = '#fde68a';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(px, py - 52, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = shirt;
    ctx.fillRect(px - 14, py - 35, 28, 40);
    ctx.strokeRect(px - 14, py - 35, 28, 40);
    ctx.beginPath();
    ctx.moveTo(px - 8, py + 5);
    ctx.lineTo(px - 10, py + 34);
    ctx.moveTo(px + 8, py + 5);
    ctx.lineTo(px + 10, py + 34);
    ctx.stroke();
  };
  drawPerson(x1 + 98, panelY + 210, '#3b82f6');
  drawPerson(x1 + 226, panelY + 210, '#ec4899');
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.fillText('Sunny morning in the park', x1 + 66, panelY + 305);

  // --- PANEL 2: Sudden dark rainstorm & umbrella ---
  const x2 = startX + panelW + gap;
  drawFrame(x2, panelY, panelW, panelH, '2');
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(x2 + 3, panelY + 3, panelW - 6, 175);
  ctx.fillStyle = '#86efac';
  ctx.fillRect(x2 + 3, panelY + 178, panelW - 6, panelH - 181);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(x2, panelY, 36, 32);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px Arial, sans-serif';
  ctx.fillText('2', x2 + 12, panelY + 23);
  // Dark cloud
  ctx.fillStyle = '#334155';
  ctx.beginPath();
  ctx.arc(x2 + 130, panelY + 62, 34, 0, Math.PI * 2);
  ctx.arc(x2 + 172, panelY + 54, 42, 0, Math.PI * 2);
  ctx.arc(x2 + 216, panelY + 64, 30, 0, Math.PI * 2);
  ctx.fill();
  // Rain drops
  ctx.strokeStyle = '#1e3a8a';
  ctx.lineWidth = 2.5;
  for (let r = 0; r < 10; r++) {
    const rx = x2 + 78 + r * 20;
    const ry = panelY + 108 + (r % 2) * 18;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx - 6, ry + 26);
    ctx.stroke();
  }
  drawPerson(x2 + 120, panelY + 214, '#3b82f6');
  drawPerson(x2 + 205, panelY + 214, '#ec4899');
  // Big umbrella overhead
  ctx.fillStyle = '#4f46e5';
  ctx.beginPath();
  ctx.arc(x2 + 162, panelY + 150, 70, Math.PI, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.fillText('Sudden rain starts pouring!', x2 + 64, panelY + 305);

  // --- PANEL 3: Cozy cafe with hot chocolate ---
  const x3 = startX + (panelW + gap) * 2;
  drawFrame(x3, panelY, panelW, panelH, '3');
  ctx.fillStyle = '#fef3c7';
  ctx.fillRect(x3 + 3, panelY + 3, panelW - 6, panelH - 6);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(x3, panelY, 36, 32);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 18px Arial, sans-serif';
  ctx.fillText('3', x3 + 12, panelY + 23);
  // Cafe sign
  ctx.fillStyle = '#7c2d12';
  ctx.fillRect(x3 + 82, panelY + 22, 160, 40);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px Arial, sans-serif';
  ctx.fillText('PARK CAFE', x3 + 106, panelY + 49);
  // Table & hot mugs
  drawPerson(x3 + 96, panelY + 200, '#3b82f6');
  drawPerson(x3 + 228, panelY + 200, '#ec4899');
  ctx.fillStyle = '#92400e';
  ctx.fillRect(x3 + 112, panelY + 195, 100, 16);
  ctx.fillRect(x3 + 156, panelY + 211, 12, 58);
  // Two mugs
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  ctx.fillRect(x3 + 132, panelY + 175, 18, 20);
  ctx.strokeRect(x3 + 132, panelY + 175, 18, 20);
  ctx.fillRect(x3 + 172, panelY + 175, 18, 20);
  ctx.strokeRect(x3 + 172, panelY + 175, 18, 20);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.fillText('Warm drinks inside the cafe', x3 + 64, panelY + 305);

  // Paper writing lines underneath (classic paper exam look)
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 4; i++) {
    const ly = 695 + i * 48;
    ctx.beginPath();
    ctx.moveTo(68, ly);
    ctx.lineTo(1132, ly);
    ctx.stroke();
  }

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 16px Arial, sans-serif';
  ctx.fillText(
    'Remember to write your story on your separate answer sheet.',
    68,
    906
  );

  return canvas.toDataURL('image/png');
}
