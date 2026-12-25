/* Each page is a single precomposited 8-bit grayscale image. The renderer
   must include all visible marks in its pixels. This is not DRM. */
;(function () {
  'use strict'
  const maxPages = 64, maxSide = 10000, maxPixels = 40000000
  const maxTotal = 512000000, maxBytes = 96 * 1024 * 1024
  const widthPt = '841.889764', heightPt = '595.275591'
  const tooBig = () => new RangeError('PDF 용량 제한(96 MB)을 초과했습니다. 시트를 나누어 저장하세요.')

  // Feed bounded pieces and consume concurrently, avoiding a second raw page copy.
  async function compress(gray, budget) {
    let pos = 0, length = 0
    const chunks = []
    const stream = new ReadableStream({
      pull(controller) {
        if (pos === gray.length) return controller.close()
        const end = Math.min(pos + 65536, gray.length)
        controller.enqueue(gray.subarray(pos, end))
        pos = end
      }
    })
    const reader = stream.pipeThrough(new CompressionStream('deflate')).getReader()
    try {
      for (;;) {
        const {value, done} = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > budget) {
          await reader.cancel()
          throw tooBig()
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    if (!length || pos !== gray.length) throw new Error('PDF 이미지 압축을 완료할 수 없습니다.')
    return {chunks,length}
  }

  async function pdf(count, render) {
    if (!Number.isSafeInteger(count) || count < 1 || count > maxPages)
      throw new RangeError('PDF는 한 번에 1~64장까지 저장할 수 있습니다.')
    if (typeof render !== 'function') throw new TypeError('도면 이미지 생성 함수가 필요합니다.')
    if (typeof CompressionStream !== 'function' || typeof ReadableStream !== 'function' || typeof TextEncoder !== 'function')
      throw new Error('이 브라우저는 이미지 PDF 압축을 지원하지 않습니다. 최신 브라우저를 사용하세요.')

    const encoder = new TextEncoder()
    const parts = [], offsets = [0]
    let bytes = 0, pixels = 0
    function write(part) {
      const data = typeof part === 'string' ? encoder.encode(part) : part
      bytes += data.byteLength
      if (bytes > maxBytes) throw tooBig()
      parts.push(data)
    }
    function start() {
      const id = offsets.length
      offsets.push(bytes)
      write(id + ' 0 obj\n')
    }
    write('%PDF-1.7\n')
    write(new Uint8Array([37,226,227,207,211,10]))
    start()
    write('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')
    start()
    const kids = Array.from({length:count}, (_,i) => (3+i*3)+' 0 R').join(' ')
    write('<< /Type /Pages /Count '+count+' /Kids ['+kids+'] >>\nendobj\n')

    // Scope the page buffer to this function so the next callback can reuse it.
    async function page(i) {
      const n = i+1
      let source
      try {
        source = await render(i)
      } catch (cause) {
        throw new Error(n+'번째 도면을 이미지로 변환하지 못했습니다.', {cause})
      }
      const {width,height,gray} = source || {}
      if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
          width < 1 || height < 1 || width > maxSide || height > maxSide || width*height > maxPixels)
        throw new RangeError(n+'번째 도면의 이미지 크기가 잘못되었거나 4천만 픽셀을 초과합니다.')
      pixels += width*height
      if (pixels > maxTotal) throw new RangeError('도면의 총 픽셀 수가 한도를 초과합니다. 시트를 나누어 저장하세요.')
      if (!ArrayBuffer.isView(gray) || Object.prototype.toString.call(gray) !== '[object Uint8Array]' ||
          gray.length !== width*height || gray.byteLength !== width*height)
        throw new TypeError(n+'번째 도면의 흑백 이미지 데이터가 올바르지 않습니다.')
      let compressed
      try {
        compressed = await compress(gray, maxBytes - bytes)
      } catch (cause) {
        if (cause instanceof RangeError && cause.message === tooBig().message) throw cause
        throw new Error(n+'번째 도면의 PDF 이미지 압축에 실패했습니다.', {cause})
      }
      const imageId = 4 + i*3
      start()
      write('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+widthPt+' '+heightPt+'] '+
        '/Resources << /XObject << /Im '+imageId+' 0 R >> >> /Contents '+(imageId+1)+' 0 R >>\nendobj\n')
      start()
      write('<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
        ' /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Interpolate false /Length '+
        compressed.length+' >>\nstream\n')
      for (const chunk of compressed.chunks) write(chunk)
      write('\nendstream\nendobj\n')
      const draw = 'q\n'+widthPt+' 0 0 '+heightPt+' 0 0 cm\n/Im Do\nQ\n'
      start()
      write('<< /Length '+draw.length+' >>\nstream\n'+draw+'endstream\nendobj\n')
    }
    for (let i=0;i<count;i++) await page(i)

    const xref = bytes
    write('xref\n0 '+offsets.length+'\n0000000000 65535 f \n')
    for (let i=1;i<offsets.length;i++) write(String(offsets[i]).padStart(10,'0')+' 00000 n \n')
    write('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n')
    try {
      const output = new Uint8Array(bytes)
      let offset = 0
      for (const part of parts) { output.set(part,offset); offset += part.byteLength }
      return output
    } catch (cause) {
      throw new Error('PDF 파일을 구성할 메모리가 부족합니다. 시트를 나누어 저장하세요.', {cause})
    }
  }

  const api = Object.freeze({pdf})
  if (typeof module === 'object' && module.exports) module.exports = api
  if (typeof window !== 'undefined') window.ReductFlat = api
})();
