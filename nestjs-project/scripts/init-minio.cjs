const {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  GetBucketPolicyCommand,
} = require('@aws-sdk/client-s3');

const bucket = process.env.S3_BUCKET;
const client = new S3Client({
  endpoint: 'http://minio:9000',
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: {
    accessKeyId: process.env.MINIO_ROOT_USER,
    secretAccessKey: process.env.MINIO_ROOT_PASSWORD,
  },
});

async function main() {
  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (error) {
    if (error.$metadata?.httpStatusCode !== 404) throw error;
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  }
  try {
    await client.send(new GetBucketPolicyCommand({ Bucket: bucket }));
    throw new Error('Bucket policy exists; inspect it before using this bucket.');
  } catch (error) {
    if (error.name !== 'NoSuchBucketPolicy') throw error;
  }
  console.log(`Private bucket ready: ${bucket}`);
}

main().catch((error) => {
  console.error('MinIO initialization failed:', error.name, error.message);
  process.exitCode = 1;
}).finally(() => client.destroy());
